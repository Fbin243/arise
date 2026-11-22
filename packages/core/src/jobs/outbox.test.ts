import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventBus } from "../bus.js";
import { Store } from "../store/index.js";
import { JOB_EVENT_MATCHED, JOB_HANDLER, JOB_TRIGGER } from "./kinds.js";
import { TriggerEngine } from "../triggers/engine.js";
import { Outbox } from "./outbox.js";
import { JobWorker } from "./worker.js";

function rig() {
  const store = new Store();
  store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  const bus = new EventBus(store);
  const worker = new JobWorker(store, {}, { now: () => 10 });
  const triggers = new TriggerEngine(store, worker);
  const outbox = new Outbox(store, bus, worker, triggers);
  return { store, bus, worker, outbox };
}

test("publishes after commit, indexes waiting steps and retries failed listeners", () => {
  const t = rig();
  const seen: string[] = [];
  t.bus.on("custom.a", (e) => seen.push(e.name));
  t.bus.on("custom.b", () => {
    throw new Error("nope");
  });
  t.store.subscriptions.add({ questId: "q", stepId: "w", eventName: "custom.a", matchExpr: { id: "A" }, cursor: 0 });
  t.store.triggers.replaceAll([
    {
      id: "vip",
      source: "yaml",
      when: ["custom.a"],
      ifExpr: null,
      filterScript: null,
      dedupeKey: null,
      debounceMs: null,
      rateLimit: null,
      concurrency: null,
      then: { uses: "event.emit" },
    },
  ]);
  t.bus.emit("custom.a", { id: "A" }, { source: "t" });
  t.bus.emit("custom.b", {}, { source: "t" });
  expect(seen).toEqual([]);
  expect(t.outbox.drain(10)).toBe(2);
  expect(seen).toEqual(["custom.a"]);
  expect(t.store.events.unpublished()).toEqual([]);
  expect(
    t.store.jobs
      .due(10)
      .map((j) => j.kind)
      .sort(),
  ).toEqual([JOB_EVENT_MATCHED, JOB_HANDLER, JOB_TRIGGER].sort());
});

test("a rolled-back emit never publishes or enqueues jobs", () => {
  const t = rig();
  const seen: string[] = [];
  t.bus.on("custom.a", (e) => seen.push(e.name));
  expect(() =>
    t.store.withTx(() => {
      t.bus.emit("custom.a", { id: "A" }, { source: "t" });
      throw new Error("boom");
    }),
  ).toThrow("boom");
  expect(t.outbox.drain(10)).toBe(0);
  expect(seen).toEqual([]);
  expect(t.store.jobs.due(10)).toEqual([]);
  t.store.withTx(() => {
    t.bus.emit("custom.a", { id: "A" }, { source: "t" });
  });
  expect(t.outbox.drain(10)).toBe(1);
  expect(seen).toEqual(["custom.a"]);
});

test("nested withTx publishes once after the outer commit", () => {
  const t = rig();
  const seen: string[] = [];
  let commits = 0;
  t.store.afterTx = () => {
    commits += 1;
    t.outbox.drain(10);
  };
  t.bus.on("custom.a", (e) => seen.push(e.name));
  t.store.withTx(() => {
    t.store.withTx(() => {
      t.bus.emit("custom.a", { id: "A" }, { source: "t" });
    });
  });
  expect(commits).toBe(1);
  expect(seen).toEqual(["custom.a"]);
});

test("handler.retry is claimed after reopen", async () => {
  const file = join(tmpdir(), `arise-handler-${String(Date.now())}.db`);
  const first = new Store(file);
  const bus = new EventBus(first);
  const worker = new JobWorker(first, {}, { now: () => 10 });
  const outbox = new Outbox(first, bus, worker);
  bus.on("custom.a", () => {
    throw new Error("nope");
  });
  bus.emit("custom.a", { n: 1 }, { source: "t" });
  outbox.drain(10);
  expect(first.jobs.due(10).some((j) => j.kind === JOB_HANDLER)).toBe(true);
  const eventId = first.jobs.due(10).find((j) => j.kind === JOB_HANDLER)?.payload["eventId"];
  first.close();
  const second = new Store(file);
  const bus2 = new EventBus(second);
  const seen: string[] = [];
  bus2.on("custom.a", (e) => seen.push(e.name));
  const recovered = new JobWorker(
    second,
    {
      [JOB_HANDLER]: async (job) => {
        const id = job.payload["eventId"];
        if (typeof id !== "string") return;
        const event = second.events.get(id);
        if (event === undefined) return;
        const errors = bus2.publish(event);
        if (errors.length > 0) throw errors[0];
      },
    },
    { now: () => 10_000 },
  );
  expect(typeof eventId).toBe("string");
  expect(await recovered.tick(10_000)).toHaveLength(1);
  expect(seen).toEqual(["custom.a"]);
  second.close();
});

test("does not rescan events already behind the subscription cursor", () => {
  const t = rig();
  t.bus.emit("custom.a", { id: "old" }, { source: "t" });
  const cursor = t.store.events.maxRowid();
  t.store.subscriptions.add({ questId: "q", stepId: "w", eventName: "custom.a", cursor });
  t.bus.emit("custom.a", { id: "new" }, { source: "t" });
  t.outbox.drain(10);
  const matched = t.store.jobs.due(10).filter((j) => j.kind === JOB_EVENT_MATCHED);
  expect(matched).toHaveLength(1);
  expect(matched[0]?.payload["name"]).toBe("custom.a");
});
