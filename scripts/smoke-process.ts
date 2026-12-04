export interface SmokeProcess {
  kill(signal: NodeJS.Signals): void;
  exited: Promise<number>;
}

type RunVersion = (
  command: string[],
  options: { timeout: number; killSignal: "SIGKILL" },
) => Pick<Bun.SyncSubprocess<"pipe", "pipe">, "stdout" | "stderr" | "exitCode" | "signalCode" | "exitedDueToTimeout">;

export function readSmokeVersion(binary: string, expectedVersion: string, run: RunVersion = Bun.spawnSync): string {
  const command = [binary, "version"];
  let timeout = 10_000;
  let result = run(command, { timeout, killSignal: "SIGKILL" });
  if (result.exitedDueToTimeout === true) {
    timeout = 30_000;
    result = run(command, { timeout, killSignal: "SIGKILL" });
  }
  const output = result.stdout.toString().trimEnd();
  if (!result.exitedDueToTimeout && result.exitCode === 0 && output.startsWith(`arise ${expectedVersion} (api `)) return output;
  const status = result.exitedDueToTimeout ? `timed out after ${String(timeout)}ms` : "failed";
  throw new Error(
    `arise version ${status} (expected arise ${expectedVersion}, exit: ${String(result.exitCode)}, ` +
      `signal: ${String(result.signalCode)}, timeout: ${String(timeout)}ms)\nstdout: ${output}\nstderr: ${result.stderr.toString().trim()}`,
  );
}

async function waitForExit(exited: Promise<number>, milliseconds: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      exited.then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function stopSmokeProcess(child: SmokeProcess, milliseconds = 6000): Promise<void> {
  child.kill("SIGTERM");
  if (await waitForExit(child.exited, milliseconds)) return;
  child.kill("SIGKILL");
  if (!(await waitForExit(child.exited, milliseconds))) throw new Error("smoke daemon did not exit after SIGKILL");
}
