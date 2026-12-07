import { CappedLog } from "./local-linux-log.ts";

export interface LoggedCommand {
  args: string[];
  cwd: string;
  log: string;
  timeoutMs: number;
  environment?: Record<string, string>;
}

function killCommand(child: Bun.Subprocess): void {
  if (process.platform === "win32") {
    child.kill("SIGKILL");
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
  }
}

async function drain(
  stream: ReadableStream<Uint8Array>,
  consume: (chunk: Uint8Array) => void,
  fail: (error: unknown) => void,
): Promise<void> {
  try {
    for await (const chunk of stream) consume(chunk);
  } catch (error) {
    fail(error);
  }
}

async function runCommand(command: LoggedCommand, log: CappedLog, signal?: AbortSignal): Promise<void> {
  const child = Bun.spawn(command.args, {
    cwd: command.cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: command.environment,
    detached: process.platform !== "win32",
  });
  let failure: Error | undefined;
  const fail = (error: unknown) => {
    if (failure !== undefined) return;
    failure = error instanceof Error ? error : new Error("command failed", { cause: error });
    try {
      killCommand(child);
    } catch (cleanupError) {
      failure = new AggregateError([failure, cleanupError], "command failed and process cleanup failed");
    }
  };
  const consume = (chunk: Uint8Array) => {
    if (failure === undefined && !log.append(chunk)) fail(new Error(`command log limit exceeded; see ${command.log}`));
  };
  const timer = setTimeout(() => fail(new Error(`command failed: timeout; see ${command.log}`)), command.timeoutMs);
  const abort = () => fail(new Error("command cancelled"));
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  try {
    const [code] = await Promise.all([child.exited.catch(fail), drain(child.stdout, consume, fail), drain(child.stderr, consume, fail)]);
    if (failure !== undefined) throw failure;
    if (code !== 0) throw new Error(`${command.args[0]} failed (${String(child.signalCode ?? code)}); see ${command.log}`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export async function loggedCommand(command: LoggedCommand, signal?: AbortSignal): Promise<void> {
  const log = new CappedLog(command.log);
  try {
    if (log.initiallyExceeded) throw new Error(`command log limit exceeded; see ${command.log}`);
    if (signal?.aborted) throw new Error("command cancelled before spawn");
    await runCommand(command, log, signal);
  } finally {
    log.close();
  }
}
