interface QueryResult {
  exitCode: number;
  stdout: Uint8Array;
  exitedDueToTimeout?: boolean;
}

interface QueryOptions {
  stdin: "ignore";
  stdout: "pipe";
  stderr: "ignore";
  timeout: number;
  killSignal: "SIGKILL";
  maxBuffer: number;
  env: Record<string, string>;
}

type Execute = (command: string[], options: QueryOptions) => QueryResult;

export function queryProcess(pid: number, execute: Execute = (command, options) => Bun.spawnSync(command, options)): string {
  const result = execute(["/bin/ps", "-o", "pgid=,lstart=", "-p", String(pid)], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: 1000,
    killSignal: "SIGKILL",
    maxBuffer: 4096,
    env: { LC_ALL: "C", TZ: "UTC" },
  });
  if (result.exitedDueToTimeout) throw Object.assign(new Error("process identity query timed out"), { code: "ETIMEDOUT" });
  if (result.exitCode !== 0) throw new Error("process identity query failed");
  return new TextDecoder().decode(result.stdout);
}

type Probe = (
  command: string[],
  options: { stdin: "ignore"; stdout: "ignore"; stderr: "ignore"; timeout: number; killSignal: "SIGKILL" },
) => {
  exitCode: number | null;
};

export function probeCommand(
  command: string[],
  timeoutMs: number,
  execute: Probe = (argv, options) => Bun.spawnSync(argv, options),
): boolean {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 60_000) throw new Error("invalid probe timeout");
  return (
    execute(command, { stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: timeoutMs, killSignal: "SIGKILL" }).exitCode === 0
  );
}
