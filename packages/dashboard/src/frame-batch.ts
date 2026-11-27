interface Scheduler {
  request: (callback: () => void) => number;
  cancel: (handle: number) => void;
}

const frames: Scheduler = {
  request: (callback) => window.requestAnimationFrame(callback),
  cancel: (handle) => window.cancelAnimationFrame(handle),
};

export function frameBatch<T>(consume: (values: T[]) => void, scheduler = frames, limit = Number.POSITIVE_INFINITY) {
  let values: T[] = [];
  let handle: number | undefined;
  const flush = () => {
    if (handle !== undefined) scheduler.cancel(handle);
    handle = undefined;
    if (values.length === 0) return;
    const pending = values;
    values = [];
    consume(pending);
  };
  return {
    push(value: T) {
      values.push(value);
      if (values.length > limit) values = values.slice(-limit);
      if (handle === undefined) handle = scheduler.request(() => { handle = undefined; flush(); });
    },
    flush,
    cancel() {
      if (handle !== undefined) scheduler.cancel(handle);
      handle = undefined;
      values = [];
    },
  };
}
