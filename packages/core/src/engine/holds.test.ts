import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { Store } from "../store/index.js";
import { triggerFromDef } from "../triggers/compile.js";
import { triggerAcquire } from "../triggers/gate.js";
import { TriggerSchema } from "../triggers/schema.js";
import { type Hold, type HoldClock, HOLD_LEASE_MS, enterNamed, enterQuest, keepHolds, leave, leaveQuest } from "./holds.js";

function fakeClock() {
  const state = { now: 0, due: [] as Array<{ at: number; run: () => void }> };
  const clock: HoldClock = {
    now: () => state.now,
    schedule: (run, ms) => {
      const entry = { at: state.now + ms, run };
      state.due.push(entry);
      return () => {
        state.due = state.due.filter((e) => e !== entry);
      };
    },
  };
  const advanceTo = (to: number, between: () => void = () => undefined) => {
    for (;;) {
      const next = state.due.filter((e) => e.at <= to).sort((a, b) => a.at - b.at)[0];
      if (next === undefined) break;
      state.due = state.due.filter((e) => e !== next);
      state.now = next.at;
      next.run();
      between();
    }
    state.now = to;
  };
  return { clock, state, advanceTo };
}

const ONE = parseConfig("limits:\n  maxConcurrent: 1\n  semaphores:\n    agent: { worker: 1 }\n");
const MINUTES = 60_000;

function quests(store: Store, ...ids: string[]): void {
  for (const id of ids) store.quests.insert({ id, repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
}

test("honors global, label, agent, model and runtime semaphores and releases on leave", () => {
  const store = new Store();
  quests(store, "a", "b");
  store.labels.set("a", "team", "core");
  store.labels.set("b", "team", "core");
  const config = parseConfig(
    "limits:\n  maxConcurrent: 2\n  semaphores: { global: 1 }\n  byLabel:\n    team:\n      core: { maxConcurrent: 1 }\n",
  );
  const a = enterQuest(store, config, "a", 10);
  expect(a?.tokens).toHaveLength(2);
  expect(enterQuest(store, config, "b", 10)).toBeUndefined();
  leave(store, a ?? { tokens: [] });
  const b = enterQuest(store, config, "b", 10);
  expect(b).toBeDefined();
  leaveQuest(store, "b");
  const limits = parseConfig("limits:\n  semaphores:\n    agent: { worker: 1 }\n    model: { m: 1 }\n    runtime: { llm: 1 }\n").limits
    .semaphores;
  const named = enterNamed({ store, holder: "a", now: 10, agent: "worker", model: "m", runtime: "llm", limits });
  expect("hold" in named && named.hold.tokens).toHaveLength(3);
  expect(enterNamed({ store, holder: "b", now: 10, agent: "worker", limits })).toEqual({ blocked: "agent:worker" });
  expect(enterNamed({ store, holder: "b", now: 10, model: "m", agent: "other", limits })).toEqual({ blocked: "model:m" });
  expect(store.semaphores.held("agent:worker", 10)).toBe(1);
});

test("a blocked quest handler stays exclusive far past the lease, then frees the slot when it ends", async () => {
  const store = new Store();
  quests(store, "a", "b");
  const t = fakeClock();
  const hold = enterQuest(store, ONE, "a", 0) as Hold;
  const stop = keepHolds(store, hold, t.clock);
  let release: () => void = () => undefined;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const handler = (async () => {
    try {
      await blocked;
    } finally {
      stop();
      leave(store, hold);
    }
  })();
  const refused: boolean[] = [];
  t.advanceTo(12 * MINUTES, () => refused.push(enterQuest(store, ONE, "b", t.state.now) === undefined));
  expect(refused).toHaveLength(72);
  expect(refused.every(Boolean)).toBe(true);
  expect(enterQuest(store, ONE, "b", t.state.now)).toBeUndefined();
  release();
  await handler;
  expect(t.state.due).toEqual([]);
  expect(enterQuest(store, ONE, "b", t.state.now)).toBeDefined();
});

test("without a heartbeat the same hold is reclaimed once its lease lapses", () => {
  const store = new Store();
  quests(store, "a", "b");
  expect(enterQuest(store, ONE, "a", 0)).toBeDefined();
  expect(enterQuest(store, ONE, "b", HOLD_LEASE_MS - 1)).toBeUndefined();
  expect(enterQuest(store, ONE, "b", HOLD_LEASE_MS + 1)).toBeDefined();
});

test("a long running step and a long running trigger keep their named and trigger holds", () => {
  const store = new Store();
  const t = fakeClock();
  const named = enterNamed({ store, holder: "q:s", now: 0, agent: "worker", limits: ONE.limits.semaphores });
  const trigger = triggerAcquire(store, { ...TRIGGER, concurrency: 1 }, "event-1", 0);
  if (!("hold" in named) || trigger === undefined) throw new Error("holds");
  const stops = [keepHolds(store, named.hold, t.clock), keepHolds(store, trigger, t.clock)];
  const refused: boolean[] = [];
  t.advanceTo(8 * MINUTES, () => {
    const other = enterNamed({ store, holder: "r:s", now: t.state.now, agent: "worker", limits: ONE.limits.semaphores });
    refused.push("blocked" in other && triggerAcquire(store, TRIGGER, "event-2", t.state.now) === undefined);
  });
  expect(refused.every(Boolean)).toBe(true);
  for (const stop of stops) stop();
  leave(store, named.hold);
  leave(store, trigger);
  expect("hold" in enterNamed({ store, holder: "r:s", now: t.state.now, agent: "worker", limits: ONE.limits.semaphores })).toBe(true);
  expect(triggerAcquire(store, TRIGGER, "event-2", t.state.now)).toBeDefined();
});

test("a killed owner stops renewing, the next owner takes the slot, and the stale owner cannot touch it", () => {
  const store = new Store();
  quests(store, "a", "b", "c");
  const t = fakeClock();
  const dead = enterQuest(store, ONE, "a", 0) as Hold;
  keepHolds(store, dead, t.clock);
  t.advanceTo(2 * HOLD_LEASE_MS);
  const killedAt = t.state.now;
  t.state.due = [];
  expect(enterQuest(store, ONE, "b", killedAt + HOLD_LEASE_MS)).toBeUndefined();
  const next = enterQuest(store, ONE, "b", killedAt + HOLD_LEASE_MS + 1);
  expect(next).toBeDefined();
  leave(store, dead);
  expect(store.semaphores.renew(dead.tokens[0] ?? "", killedAt + 10 * MINUTES)).toBe(false);
  expect(enterQuest(store, ONE, "c", killedAt + HOLD_LEASE_MS + 2)).toBeUndefined();
});

test("a reclaimed job takes over its own trigger hold and the stale run cannot release it", () => {
  const store = new Store();
  const stale = triggerAcquire(store, TRIGGER, "event-1", 0) as Hold;
  const reclaimed = triggerAcquire(store, TRIGGER, "event-1", 5) as Hold;
  expect(reclaimed).toBeDefined();
  leave(store, stale);
  expect(triggerAcquire(store, TRIGGER, "event-2", 6)).toBeUndefined();
  leave(store, reclaimed);
  expect(triggerAcquire(store, TRIGGER, "event-2", 7)).toBeDefined();
});

const TRIGGER = triggerFromDef(
  TriggerSchema.parse(JSON.parse('{"id":"vip","when":"custom.a","concurrency":1,"then":{"uses":"event.emit"}}')),
);
