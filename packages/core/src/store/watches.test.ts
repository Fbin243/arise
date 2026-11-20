import { expect, test } from "bun:test";
import { Store } from "./index.js";

function rig() {
  const store = new Store();
  const make = (extra: Record<string, unknown> = {}) =>
    store.watches.create({ watcherId: "w", params: { a: "1" }, origin: "user", everyMs: 1000, ...extra }, 10);
  return { store, make };
}

test("creates, finds and filters watch instances", () => {
  const { store, make } = rig();
  const a = make({ key: "k1", deliver: ["local"], expiresAt: 99 });
  const b = make({ watcherId: "other" });
  expect(a).toMatchObject({ key: "k1", deliver: ["local"], expiresAt: 99, params: { a: "1" }, status: "active" });
  expect(store.watches.byKey("k1")?.id).toBe(a.id);
  expect(store.watches.find(a.id.slice(0, 8))?.id).toBe(a.id);
  expect(store.watches.get("missing")).toBeUndefined();
  expect(() => store.watches.must("missing")).toThrow();
  expect(store.watches.list({ watcherId: "other" }).map((i) => i.id)).toEqual([b.id]);
  expect(store.watches.list({ status: "stopped" })).toEqual([]);
});

test("moves through runs, failures, status, cadence and health", () => {
  const { store, make } = rig();
  const w = make();
  store.watches.begin(w.id, 20);
  store.watches.success(w.id, { seen: 1 }, 21);
  expect(store.watches.must(w.id)).toMatchObject({ runs: 1, failures: 0, state: { seen: 1 }, lastRunAt: 20 });
  expect(store.watches.failure(w.id, "boom", 22)).toBe(1);
  expect(store.watches.must(w.id).lastError).toBe("boom");
  store.watches.setCadence(w.id, 5000, 23);
  store.watches.extend(w.id, 500, 23);
  store.watches.setUnhealthy(w.id, 24);
  expect(store.watches.must(w.id)).toMatchObject({ everyMs: 5000, expiresAt: 500, unhealthyAt: 24 });
  store.watches.resetState(w.id, 25);
  expect(store.watches.must(w.id).state).toEqual({});
  expect(store.watches.setStatus(w.id, "stopped", "done", 26)).toBe(true);
  expect(store.watches.setStatus(w.id, "expired", "again", 27)).toBe(false);
  store.watches.reactivate(w.id, 28, null);
  expect(store.watches.must(w.id)).toMatchObject({ status: "active", failures: 0, lastError: null });
});

test("records runs, prunes them and purges stale instances", () => {
  const { store, make } = rig();
  const w = make();
  const run = store.watches.addRun(w, 30);
  store.watches.finishRun(run, { status: "success", detail: "ok", events: 1, at: 31 });
  expect(store.watches.runs(w.id)).toMatchObject([{ id: run, status: "success", events: 1 }]);
  expect(store.watches.lastOkAt(w.id)).toBe(30);
  for (let i = 0; i < 150; i++) store.watches.addRun(w, 40 + i);
  store.watches.prune(w.id);
  expect(store.watches.runs(w.id, 100).length).toBeLessThan(150);
  const old = make({ origin: "agent" });
  store.watches.setStatus(old.id, "stopped", null, 5);
  expect(store.watches.purgeStale(100)).toBe(1);
  expect(store.watches.get(old.id)).toBeUndefined();
  store.watches.remove(w.id);
  expect(store.watches.runs(w.id)).toEqual([]);
});
