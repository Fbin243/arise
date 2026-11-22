export interface EventStream<T> {
  emit(item: T): void;
  close(): void;
  [Symbol.asyncIterator](): AsyncIterator<T>;
}

export function createEventStream<T>(): EventStream<T> {
  const pending: T[] = [];
  const waiters: Array<(ready: boolean) => void> = [];
  let closed = false;

  function wake(): void {
    for (const waiter of waiters.splice(0)) waiter(true);
  }

  return {
    emit(item) {
      if (closed) return;
      pending.push(item);
      wake();
    },
    close() {
      closed = true;
      wake();
    },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        const item = pending.shift();
        if (item !== undefined) {
          yield item;
          continue;
        }
        if (closed) return;
        await new Promise<void>((resolve) => {
          waiters.push(() => {
            resolve();
          });
        });
      }
    },
  };
}
