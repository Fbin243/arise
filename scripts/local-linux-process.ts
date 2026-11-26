import { type ChildProcess, spawn } from "node:child_process";
import { CappedLog } from "./local-linux-log.ts";

export interface LoggedCommand {
  args: string[];
  cwd: string;
  log: string;
  timeoutMs: number;
  environment?: Record<string, string>;
}

function killCommand(child: ChildProcess): void {
  if (process.platform === "win32" || child.pid === undefined) {
    child.kill("SIGKILL");
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
  }
}

export async function loggedCommand(command: LoggedCommand, signal?: AbortSignal): Promise<void> {
  const log = new CappedLog(command.log);
  try {
    if (log.initiallyExceeded) throw new Error(`command log limit exceeded; see ${command.log}`);
    if (signal?.aborted) throw new Error("command cancelled before spawn");
    await new Promise<void>((resolve, reject) => {
      const child = spawn(command.args[0] ?? "", command.args.slice(1), {
        cwd: command.cwd,
        stdio: ["ignore", "pipe", "pipe"],
        env: command.environment,
        detached: process.platform !== "win32",
      });
      let failure: Error | undefined;
      const fail = (error: Error) => {
        failure ??= error;
        try {
          killCommand(child);
        } catch (cleanupError) {
          failure = new AggregateError([failure, cleanupError], "command failed and process cleanup failed");
        }
      };
      const consume = (chunk: Buffer) => {
        if (failure !== undefined) return;
        try {
          if (!log.append(chunk)) fail(new Error(`command log limit exceeded; see ${command.log}`));
        } catch (error) {
          fail(error instanceof Error ? error : new Error("command log write failed"));
        }
      };
      child.stdout.on("data", consume);
      child.stderr.on("data", consume);
      child.stdout.once("error", fail);
      child.stderr.once("error", fail);
      child.once("error", fail);
      const timer = setTimeout(() => fail(new Error(`command failed: timeout; see ${command.log}`)), command.timeoutMs);
      const abort = () => fail(new Error("command cancelled"));
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      child.once("close", (code) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        if (failure !== undefined) reject(failure);
        else if (code === 0) resolve();
        else reject(new Error(`${command.args[0]} failed (${String(code)}); see ${command.log}`));
      });
    });
  } finally {
    log.close();
  }
}
