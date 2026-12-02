export interface ManagedCommandOptions {
  cwd?: string | undefined;
  env?: Record<string, string | undefined> | undefined;
  reject?: boolean;
  maxOutputBytes?: number;
  timeoutMs?: number;
}

export interface ManagedCommandResult {
  exitCode: number;
  stdout: string;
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

async function output(stream: ReadableStream<Uint8Array>, limit: number): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > limit) throw new Error("managed command output exceeds limit");
      parts.push(decoder.decode(chunk.value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join("").replace(/\r?\n$/, "");
  } finally {
    reader.releaseLock();
  }
}

export async function runManagedCommand(command: string[], options: ManagedCommandOptions = {}): Promise<ManagedCommandResult> {
  const limit = options.maxOutputBytes ?? 100_000_000;
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error("invalid managed command output limit");
  const timeout = options.timeoutMs;
  if (timeout !== undefined && (!Number.isSafeInteger(timeout) || timeout <= 0 || timeout > 2_147_483_647)) {
    throw new Error("invalid managed command timeout");
  }
  const { spawnManaged } = await import("./managed-process.js");
  const process = await spawnManaged(command, { cwd: options.cwd, env: options.env });
  const timer = timeout === undefined ? undefined : setTimeout(() => process.kill(), timeout);
  try {
    await process.stdin.end();
    const [stdout, stderr, exitCode] = await Promise.all([output(process.stdout, limit), output(process.stderr, limit), process.exited]);
    const result = { stdout, stderr, exitCode };
    if (options.reject !== false && exitCode !== 0) throw new ManagedCommandError(result);
    return result;
  } finally {
    clearTimeout(timer);
    if (process.exitCode === null) process.kill();
    await process.exited;
  }
}
