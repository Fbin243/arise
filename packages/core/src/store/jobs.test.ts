import { expect, test } from "bun:test";
import { Store } from "./index.js";

test("due trigger jobs are drained before wait resolution so one batch can prefer failure", () => {
  const store = new Store();
  store.jobs.enqueue({ kind: "wait.resolve", payload: { token: "t" }, runAt: 1 });
  store.jobs.enqueue({ kind: "trigger.run", payload: { triggerId: "failure" }, runAt: 10 });
  store.jobs.enqueue({ kind: "trigger.run", payload: { triggerId: "future" }, runAt: 100 });
  const trigger = store.jobs.claim("w", 10);
  expect(trigger).toMatchObject({ kind: "trigger.run", payload: { triggerId: "failure" } });
  store.jobs.complete(trigger?.id ?? "", "w");
  expect(store.jobs.claim("resolver", 10)?.kind).toBe("wait.resolve");
  store.close();
});

test("enqueues, claims with a lease, completes and retries with backoff", () => {
  const store = new Store();
  const id = store.jobs.enqueue({ kind: "quest.run", payload: { questId: "q" }, runAt: 10, dedupeKey: "quest:q:run" });
  expect(id).toBeDefined();
  expect(store.jobs.enqueue({ kind: "quest.run", payload: { questId: "q" }, runAt: 5, dedupeKey: "quest:q:run" })).toBe(id);
  expect(store.jobs.claim("w1", 4)).toBeUndefined();
  const claimed = store.jobs.claim("w1", 10);
  expect(claimed).toMatchObject({ kind: "quest.run", attempts: 1, leaseOwner: "w1" });
  expect(store.jobs.claim("w2", 10)).toBeUndefined();
  expect(store.jobs.claim("w2", (claimed?.leaseUntil ?? 0) + 1)).toMatchObject({ id: claimed?.id, attempts: 2, leaseOwner: "w2" });
  store.jobs.retry(claimed?.id ?? "", 50);
  expect(store.jobs.claim("w3", 40)).toBeUndefined();
  const again = store.jobs.claim("w3", 50);
  expect(again?.attempts).toBe(3);
  store.jobs.complete(again?.id ?? "");
  expect(store.jobs.get(again?.id ?? "")).toBeUndefined();
});

test("enqueue while leased stores a successor that complete promotes", () => {
  const store = new Store();
  const id = store.jobs.enqueue({ kind: "cron.run", payload: { n: 1 }, runAt: 100, dedupeKey: "cron:k" });
  const claimed = store.jobs.claim("w1", 100);
  expect(claimed?.id).toBe(id);
  expect(store.jobs.enqueue({ kind: "cron.run", payload: { n: 2 }, runAt: 200, dedupeKey: "cron:k" })).toBe(id);
  expect(store.jobs.get(id ?? "")?.nextRunAt).toBe(200);
  store.jobs.complete(id ?? "", "w1");
  expect(store.jobs.byDedupe("cron:k")).toMatchObject({ runAt: 200, leaseOwner: null, payload: { n: 2 }, attempts: 0 });
});

test("due lists unleased jobs and removeByDedupe drops them", () => {
  const store = new Store();
  store.jobs.enqueue({ kind: "watch.run", payload: { id: "a" }, runAt: 1, dedupeKey: "watch:a" });
  store.jobs.enqueue({ kind: "watch.run", payload: { id: "b" }, runAt: 3 });
  expect(store.jobs.due(2).map((j) => j.payload["id"])).toEqual(["a"]);
  expect(store.jobs.byDedupe("watch:a")?.kind).toBe("watch.run");
  store.jobs.removeByDedupe("watch:a");
  expect(store.jobs.due(10)).toHaveLength(1);
});

test("renew extends only the owner's lease and a failed job with a successor continues", () => {
  const store = new Store();
  const id = store.jobs.enqueue({ kind: "cron.run", payload: { n: 1 }, runAt: 100, dedupeKey: "cron:k" });
  const claimed = store.jobs.claim("w1", 100, 10);
  expect(store.jobs.renew(id ?? "", "w2", 500)).toBe(false);
  expect(store.jobs.renew(id ?? "", "w1", 500)).toBe(true);
  expect(store.jobs.claim("w2", 200)).toBeUndefined();
  expect(claimed?.leaseOwner).toBe("w1");
  store.jobs.enqueue({ kind: "cron.run", payload: { n: 2 }, runAt: 300, dedupeKey: "cron:k" });
  expect(store.jobs.fail(id ?? "", "boom", "w2")).toBe("stale");
  expect(store.jobs.fail(id ?? "", "boom", "w1")).toBe("continued");
  expect(store.jobs.failed()).toEqual([]);
  expect(store.jobs.byDedupe("cron:k")).toMatchObject({ runAt: 300, payload: { n: 2 }, failed: 0 });
  const lone = store.jobs.enqueue({ kind: "x", payload: {}, runAt: 1 });
  store.jobs.claim("w1", 1);
  expect(store.jobs.fail(lone ?? "", "dead", "w1")).toBe("failed");
  expect(store.jobs.failed().map((j) => j.lastError)).toEqual(["dead"]);
});

test("depth separates ready, scheduled, running and failed jobs per kind", () => {
  const store = new Store();
  store.jobs.enqueue({ kind: "a", payload: {}, runAt: 1 });
  store.jobs.enqueue({ kind: "a", payload: {}, runAt: 2 });
  store.jobs.enqueue({ kind: "a", payload: {}, runAt: 500 });
  store.jobs.enqueue({ kind: "b", payload: {}, runAt: 3 });
  const claimed = store.jobs.claim("w", 10, 1000);
  expect(claimed?.kind).toBe("a");
  const failing = store.jobs.claim("w", 10, 1000);
  store.jobs.fail(failing?.id ?? "", "boom", "w");
  expect(store.jobs.depth(10)).toEqual([
    { kind: "a", state: "failed", count: 1 },
    { kind: "a", state: "running", count: 1 },
    { kind: "a", state: "scheduled", count: 1 },
    { kind: "b", state: "ready", count: 1 },
  ]);
  store.close();
});
