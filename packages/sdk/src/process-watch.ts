interface WatchClock {
  after(check: () => void, delay: number): () => void;
}

const clock: WatchClock = {
  after(check, delay) {
    const timer = setTimeout(check, delay);
    return () => clearTimeout(timer);
  },
};

export function watchProcess(check: () => void, scheduler: WatchClock = clock): () => void {
  let stopped = false;
  let cancel: () => void;
  const tick = (): void => {
    if (stopped) return;
    check();
    if (!stopped) cancel = scheduler.after(tick, 1000);
  };
  cancel = scheduler.after(tick, 1000);
  return () => {
    stopped = true;
    cancel();
  };
}
