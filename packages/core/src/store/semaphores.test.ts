import { expect, test } from "bun:test";
import { Store } from "./index.js";

test("acquires up to the limit, takes over per holder and expires leases", () => {
  const store = new Store();
  const global = { key: "global", limit: 1, now: 10 };
  const a = store.semaphores.acquire({ ...global, holder: "a" });
  expect(a).toBeDefined();
  const again = store.semaphores.acquire({ ...global, holder: "a" });
  expect(again).toBeDefined();
  expect(again).not.toBe(a);
  expect(store.semaphores.acquire({ ...global, holder: "b" })).toBeUndefined();
  expect(store.semaphores.held("global", 10)).toBe(1);
  store.semaphores.release(again ?? "");
  const b = store.semaphores.acquire({ ...global, holder: "b" });
  expect(b).toBeDefined();
  expect(store.semaphores.acquire({ key: "agent:w", holder: "c", limit: 1, now: 10, until: 20 })).toBeDefined();
  expect(store.semaphores.acquire({ key: "agent:w", holder: "d", limit: 1, now: 21 })).toBeDefined();
  store.semaphores.releaseHolder("b");
  expect(store.semaphores.held("global", 10)).toBe(0);
});

test("renew extends only a live hold, and a stale token can neither renew nor release a taken-over hold", () => {
  const store = new Store();
  const old = store.semaphores.acquire({ key: "k", holder: "h", limit: 1, now: 0, until: 30 });
  expect(store.semaphores.renew(old ?? "", 60)).toBe(true);
  expect(store.semaphores.acquire({ key: "k", holder: "other", limit: 1, now: 59 })).toBeUndefined();
  expect(store.semaphores.acquire({ key: "k", holder: "other", limit: 1, now: 61 })).toBeDefined();
  expect(store.semaphores.renew(old ?? "", 500)).toBe(false);
  store.semaphores.release(old ?? "");
  expect(store.semaphores.held("k", 62)).toBe(1);
});

test("releaseHolderPrefix drops the step holders of one quest only", () => {
  const store = new Store();
  for (const holder of ["q1:build", "q1:test", "q2:build", "q1"])
    store.semaphores.acquire({ key: `agent:${holder}`, holder, limit: 1, now: 0 });
  store.semaphores.releaseHolderPrefix("q1:");
  expect(["q1:build", "q1:test", "q2:build", "q1"].map((h) => store.semaphores.held(`agent:${h}`, 0))).toEqual([0, 0, 1, 1]);
});
