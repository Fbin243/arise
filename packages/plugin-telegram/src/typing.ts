export interface TypingLoop {
  set(questId: string, on: boolean): void;
  stop(): void;
}

export function createTypingLoop(send: () => Promise<void>, intervalMs = 4000): TypingLoop {
  const active = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  const tick = (): void => {
    void send().catch(() => undefined);
  };
  const halt = (): void => {
    if (timer === undefined) return;
    clearInterval(timer);
    timer = undefined;
  };
  return {
    set(questId, on) {
      if (on) active.add(questId);
      else active.delete(questId);
      if (active.size === 0) {
        halt();
        return;
      }
      if (timer !== undefined) return;
      tick();
      timer = setInterval(tick, intervalMs);
    },
    stop() {
      active.clear();
      halt();
    },
  };
}
