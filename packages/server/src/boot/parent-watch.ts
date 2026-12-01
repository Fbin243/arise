import { type ProcessObservation, probeProcess } from "@arise/sdk/process";

export interface ParentWatchOptions {
  intervalMs?: number;
  startId?: string | undefined;
  probe?: (pid: number) => ProcessObservation;
}

export interface ParentWatch {
  stop(): void;
}

export const PARENT_POLL_MS = 2000;

export function processAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  return probeProcess(pid).status !== "dead";
}

export function watchParent(pid: number, onGone: () => void, options: ParentWatchOptions = {}): ParentWatch {
  const probe = options.probe ?? probeProcess;
  let startId = options.startId;
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  function check(): void {
    if (stopped) return;
    const observed = probe(pid);
    if (observed.status === "unknown") return;
    if (observed.status === "alive") {
      startId ??= observed.identity.startId;
      if (observed.identity.startId === startId) return;
    }
    stop();
    onGone();
  }
  function stop(): void {
    stopped = true;
    if (timer === undefined) return;
    clearInterval(timer);
    timer = undefined;
  }
  check();
  if (!stopped) {
    timer = setInterval(check, options.intervalMs ?? PARENT_POLL_MS);
    timer.unref();
  }
  return { stop };
}
