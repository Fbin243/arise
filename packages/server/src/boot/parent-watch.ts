import { processLockDeps } from "./home-lock.js";

export interface ParentWatchOptions {
  intervalMs?: number;
  alive?: (pid: number) => boolean;
  startId?: (pid: number) => string | undefined;
}

export interface ParentWatch {
  stop(): void;
}

export const PARENT_POLL_MS = 2000;

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && Reflect.get(error, "code") === "EPERM";
  }
}

export function watchParent(pid: number, onGone: () => void, options: ParentWatchOptions = {}): ParentWatch {
  const alive = options.alive ?? processAlive;
  const readIdentity = options.startId ?? processLockDeps.startId;
  const startId = (target: number): string | undefined => readIdentity(target) || undefined;
  let identity = startId(pid);
  let timer: ReturnType<typeof setInterval> | undefined = setInterval(() => {
    const current = startId(pid);
    identity ??= current;
    if (alive(pid) && (identity === undefined || current === undefined || identity === current)) return;
    stop();
    onGone();
  }, options.intervalMs ?? PARENT_POLL_MS);
  timer.unref();
  function stop(): void {
    if (timer === undefined) return;
    clearInterval(timer);
    timer = undefined;
  }
  return { stop };
}
