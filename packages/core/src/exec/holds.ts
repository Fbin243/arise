import type { AriseConfig } from "../config.js";
import type { Store } from "../store/index.js";

export const HOLD_LEASE_MS = 30_000;

export interface Hold {
  tokens: string[];
}

export interface HoldClock {
  now: () => number;
  schedule: (run: () => void, ms: number) => () => void;
}

const realClock: HoldClock = {
  now: () => Date.now(),
  schedule: (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => {
      clearTimeout(timer);
    };
  },
};

export function leave(store: Store, hold: Hold): void {
  for (const token of hold.tokens) store.semaphores.release(token);
}

export function keepHolds(store: Store, hold: Hold, clock: HoldClock = realClock): () => void {
  let cancel: () => void = () => undefined;
  let live = true;
  const beat = (): void => {
    if (!live) return;
    const until = clock.now() + HOLD_LEASE_MS;
    const renewed = hold.tokens.map((token) => store.semaphores.renew(token, until));
    if (!renewed.every(Boolean)) return;
    cancel = clock.schedule(beat, HOLD_LEASE_MS / 3);
  };
  cancel = clock.schedule(beat, HOLD_LEASE_MS / 3);
  return () => {
    live = false;
    cancel();
  };
}

function take(store: Store, hold: Hold, request: { key: string; holder: string; limit: number; now: number }): boolean {
  const token = store.semaphores.acquire({ ...request, until: request.now + HOLD_LEASE_MS });
  if (token === undefined) return false;
  hold.tokens.push(token);
  return true;
}

export function enterQuest(store: Store, config: AriseConfig, questId: string, now: number): Hold | undefined {
  const hold: Hold = { tokens: [] };
  const global = config.limits.semaphores.global ?? config.limits.maxConcurrent;
  if (!take(store, hold, { key: "global", holder: questId, limit: global, now })) return undefined;
  for (const [key, value] of Object.entries(store.labels.all(questId))) {
    const max = config.limits.byLabel[key]?.[value]?.maxConcurrent;
    if (max === undefined) continue;
    if (!take(store, hold, { key: `label:${key}:${value}`, holder: questId, limit: max, now })) {
      leave(store, hold);
      return undefined;
    }
  }
  return hold;
}

export function leaveQuest(store: Store, questId: string): void {
  store.semaphores.releaseHolder(questId);
}

export function enterNamed(input: {
  store: Store;
  holder: string;
  now: number;
  agent?: string;
  model?: string;
  runtime?: string;
  limits: AriseConfig["limits"]["semaphores"];
}): { hold: Hold } | { blocked: string } {
  const tries: Array<{ key: string; limit: number }> = [];
  if (input.agent !== undefined) {
    const limit = input.limits.agent[input.agent];
    if (limit !== undefined) tries.push({ key: `agent:${input.agent}`, limit });
  }
  if (input.model !== undefined) {
    const limit = input.limits.model[input.model];
    if (limit !== undefined) tries.push({ key: `model:${input.model}`, limit });
  }
  if (input.runtime !== undefined) {
    const limit = input.limits.runtime[input.runtime];
    if (limit !== undefined) tries.push({ key: `runtime:${input.runtime}`, limit });
  }
  const hold: Hold = { tokens: [] };
  for (const item of tries) {
    if (take(input.store, hold, { key: item.key, holder: input.holder, limit: item.limit, now: input.now })) continue;
    leave(input.store, hold);
    return { blocked: item.key };
  }
  return { hold };
}
