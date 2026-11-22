import { ignoreFailure } from "@arise/sdk";

export interface TypingLoop {
  set(questId: string, on: boolean): void;
  stop(): void;
}

export type Every = (fn: () => void, ms: number) => () => void;

const realEvery: Every = (fn, ms) => {
  const timer = setInterval(fn, ms);
  return () => clearInterval(timer);
};

export function createTypingLoop(
  send: () => Promise<void>,
  report: (message: string) => void,
  intervalMs = 4000,
  every: Every = realEvery,
): TypingLoop {
  const active = new Set<string>();
  let cancel: (() => void) | undefined;
  const tick = (): void => {
    void ignoreFailure(send(), report);
  };
  const halt = (): void => {
    if (cancel === undefined) return;
    cancel();
    cancel = undefined;
  };
  return {
    set(questId, on) {
      if (on) active.add(questId);
      else active.delete(questId);
      if (active.size === 0) {
        halt();
        return;
      }
      if (cancel !== undefined) return;
      tick();
      cancel = every(tick, intervalMs);
    },
    stop() {
      active.clear();
      halt();
    },
  };
}
