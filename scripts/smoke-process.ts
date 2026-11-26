export interface SmokeProcess {
  kill(signal: NodeJS.Signals): void;
  exited: Promise<number>;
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
