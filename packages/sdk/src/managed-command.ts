export interface ManagedCommandOptions {
  cwd?: string | undefined;
  env?: Record<string, string | undefined> | undefined;
  extendEnv?: boolean;
  input?: string | Uint8Array;
  reject?: boolean;
  stripFinalNewline?: boolean;
  maxOutputBytes?: number;
  timeoutMs?: number;
}

export interface ManagedCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface ManagedCommandBytes {
  exitCode: number;
  stdout: Uint8Array;
  stderr: string;
}

export class ManagedCommandError extends Error {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;

  constructor(result: ManagedCommandResult) {
    super(`managed command exited with ${result.exitCode}`);
    this.name = "ManagedCommandError";
    this.exitCode = result.exitCode;
    this.stdout = result.stdout;
    this.stderr = result.stderr;
  }
}

export class ManagedOutputLimitError extends Error {
  constructor() {
    super("managed command output exceeds limit");
    this.name = "ManagedOutputLimitError";
  }
}

async function collect(stream: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array> {
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > limit) throw new ManagedOutputLimitError();
      parts.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(parts);
}

async function feed(stdin: Bun.FileSink, input: string | Uint8Array | undefined): Promise<void> {
  try {
    if (input !== undefined) stdin.write(input);
    await stdin.end();
  } catch (error) {
    if (!(error instanceof Error && Reflect.get(error, "code") === "EPIPE")) throw error;
  }
}

function text(bytes: Uint8Array, strip: boolean): string {
  const decoded = new TextDecoder().decode(bytes);
  return strip ? decoded.replace(/\r?\n$/, "") : decoded;
}

function validated(options: ManagedCommandOptions): { limit: number; timeout: number | undefined } {
  const limit = options.maxOutputBytes ?? 100_000_000;
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error("invalid managed command output limit");
  const timeout = options.timeoutMs;
  if (timeout !== undefined && (!Number.isSafeInteger(timeout) || timeout <= 0 || timeout > 2_147_483_647)) {
    throw new Error("invalid managed command timeout");
  }
  return { limit, timeout };
}

async function environment(options: ManagedCommandOptions): Promise<Record<string, string | undefined> | undefined> {
  if (options.extendEnv !== true) return options.env;
  const { inheritedEnvironment } = await import("./process-supervisor.js");
  return { ...inheritedEnvironment(), ...options.env };
}

async function execute(
  command: string[],
  options: ManagedCommandOptions,
): Promise<{ exitCode: number; stdout: Uint8Array; stderr: Uint8Array }> {
  const { limit, timeout } = validated(options);
  const { spawnManaged } = await import("./managed-process.js");
  const process = await spawnManaged(command, { cwd: options.cwd, env: await environment(options) });
  const timer = timeout === undefined ? undefined : setTimeout(() => process.kill(), timeout);
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      collect(process.stdout, limit),
      collect(process.stderr, limit),
      process.exited,
      feed(process.stdin, options.input),
    ]);
    return { exitCode, stdout, stderr };
  } finally {
    clearTimeout(timer);
    if (process.exitCode === null) process.kill();
    await process.exited;
  }
}

export async function runManagedCommand(command: string[], options: ManagedCommandOptions = {}): Promise<ManagedCommandResult> {
  const raw = await execute(command, options);
  const strip = options.stripFinalNewline !== false;
  const result = { stdout: text(raw.stdout, strip), stderr: text(raw.stderr, strip), exitCode: raw.exitCode };
  if (options.reject !== false && result.exitCode !== 0) throw new ManagedCommandError(result);
  return result;
}

export async function runManagedCommandBytes(command: string[], options: ManagedCommandOptions = {}): Promise<ManagedCommandBytes> {
  const raw = await execute(command, options);
  const result = { stdout: raw.stdout, stderr: text(raw.stderr, options.stripFinalNewline !== false), exitCode: raw.exitCode };
  if (options.reject !== false && result.exitCode !== 0) {
    throw new ManagedCommandError({ ...result, stdout: text(raw.stdout, false) });
  }
  return result;
}
