interface WorkerExit {
  code: number | null;
  signal: string | null;
  error?: string;
}

export async function awaitWorkerReady(ready: Promise<void>, exited: Promise<WorkerExit>, timeoutMs = 30_000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`fixture startup timed out before publication-ready (${timeoutMs} ms)`)), timeoutMs);
  });
  try {
    await Promise.race([
      ready,
      expired,
      exited.then((exit) => {
        throw new Error(
          `fixture worker exited before readiness: code=${String(exit.code)} signal=${exit.signal ?? "none"} ${exit.error ?? ""}`,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
