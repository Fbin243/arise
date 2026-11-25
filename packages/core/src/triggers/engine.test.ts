import { expect, test } from "bun:test";
import { EventBus } from "../bus.js";
import { JOB_TRIGGER } from "../jobs/kinds.js";
import { JobWorker } from "../jobs/worker.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import { triggerFromDef } from "./compile.js";
import { TriggerEngine } from "./engine.js";
import { triggerDef } from "../__tests__/automation.js";
import { captureTelemetry } from "../telemetry/test-support.js";

test("queues a then: job for matching events and dedupes", () => {
  const store = new Store();
  const worker = new JobWorker(store, {}, { now: () => 10 });
  const engine = new TriggerEngine(store, worker);
  store.triggers.replaceAll([
    triggerFromDef(
      triggerDef({
        id: "vip",
        when: ["custom.a"],
        match: { priority: "high" },
        dedupeKey: "{{ event.id }}",
        then: { uses: "pipeline.start", with: { pipeline: "p" } },
      }),
    ),
  ]);
  const bus = new EventBus(store);
  const high = bus.emit("custom.a", { priority: "high", id: "1" }, { source: "t" });
  const low = bus.emit("custom.a", { priority: "low", id: "2" }, { source: "t" });
  expect(high).toBeDefined();
  expect(engine.consider(high ?? { id: "", name: "", key: null, payload: {}, source: "", createdAt: 0 }, 10)).toHaveLength(1);
  expect(engine.consider(low ?? { id: "", name: "", key: null, payload: {}, source: "", createdAt: 0 }, 10)).toEqual([]);
  const again = bus.emit("custom.a", { priority: "high", id: "1", n: 2 }, { source: "t" });
  expect(again).toBeDefined();
  if (again !== undefined) {
    expect(engine.consider(again, 11)).toEqual([]);
    expect(store.jobs.byDedupe("trigger:vip:1")?.payload["eventId"]).toBe(high?.id);
    expect(store.jobs.byDedupe("trigger:vip:1")?.runAt).toBe(10);
  }
  expect(store.jobs.due(11).map((j) => j.kind)).toEqual([JOB_TRIGGER]);
});

test("debounce coalesces onto the latest event and resets runAt", () => {
  const store = new Store();
  const worker = new JobWorker(store, {}, { now: () => 10 });
  const engine = new TriggerEngine(store, worker);
  store.triggers.replaceAll([
    triggerFromDef(
      triggerDef({
        id: "burst",
        when: "custom.a",
        dedupeKey: "{{ event.pr }}",
        debounce: "5s",
        then: { uses: "event.emit", with: { event: "custom.out" } },
      }),
    ),
  ]);
  const bus = new EventBus(store);
  const first = bus.emit("custom.a", { pr: "1", n: 1 }, { source: "t" });
  const second = bus.emit("custom.a", { pr: "1", n: 2 }, { source: "t" });
  expect(engine.consider(first ?? { id: "", name: "", key: null, payload: {}, source: "", createdAt: 0 }, 10)).toHaveLength(1);
  expect(engine.consider(second ?? { id: "", name: "", key: null, payload: {}, source: "", createdAt: 0 }, 12)).toHaveLength(1);
  const job = store.jobs.byDedupe("trigger:burst:1");
  expect(job?.runAt).toBe(5012);
  expect(job?.payload["eventId"]).toBe(second?.id);
});

const NONE = { id: "", name: "", key: null, payload: {}, source: "", createdAt: 0 };

test("a burst groups under one job with a count, resets the window and stops at maxWait", () => {
  const store = new Store();
  const worker = new JobWorker(store, {}, { now: () => 0 });
  const engine = new TriggerEngine(store, worker);
  store.triggers.replaceAll([
    {
      ...triggerFromDef(
        triggerDef({ id: "g", when: "custom.a", dedupeKey: "{{ event.pr }}", debounce: "5s", then: { uses: "event.emit" } }),
      ),
      maxWaitMs: 12_000,
    },
  ]);
  const bus = new EventBus(store);
  const at = [1000, 4000, 7000, 10_000, 13_000];
  const runAts: number[] = [];
  for (const [i, now] of at.entries()) {
    const event = bus.emit("custom.a", { pr: "1", n: i }, { source: "t" }) ?? NONE;
    engine.consider(event, now);
    runAts.push(store.jobs.byDedupe("trigger:g:1")?.runAt ?? -1);
  }
  expect(runAts).toEqual([6000, 9000, 12_000, 13_000, 13_000]);
  const job = store.jobs.byDedupe("trigger:g:1");
  expect(job?.payload).toMatchObject({ count: 5 });
  expect(store.jobs.due(100_000)).toHaveLength(1);
});

test("a debounced key opens a new group after the first one ran and while one is running", () => {
  const store = new Store();
  const worker = new JobWorker(store, {}, { now: () => 0 });
  const engine = new TriggerEngine(store, worker);
  store.triggers.replaceAll([
    triggerFromDef(triggerDef({ id: "g", when: "custom.a", dedupeKey: "{{ event.pr }}", debounce: "1s", then: { uses: "event.emit" } })),
  ]);
  const bus = new EventBus(store);
  const first = bus.emit("custom.a", { pr: "1" }, { source: "t" }) ?? NONE;
  engine.consider(first, 0);
  const running = store.jobs.claim("w", 1000);
  const during = bus.emit("custom.a", { pr: "1", late: 1 }, { source: "t" }) ?? NONE;
  const lateAgain = bus.emit("custom.a", { pr: "1", late: 2 }, { source: "t" }) ?? NONE;
  engine.consider(during, 1100);
  engine.consider(lateAgain, 1200);
  expect(store.jobs.get(running?.id ?? "")).toMatchObject({ nextRunAt: 2200, nextPayload: { count: 2, eventId: lateAgain.id } });
  store.triggers.finishRun("g", first.id, "done", 1300);
  store.jobs.complete(running?.id ?? "", "w");
  expect(store.jobs.byDedupe("trigger:g:1")).toMatchObject({ runAt: 2200, payload: { count: 2, eventId: lateAgain.id } });
  expect(store.triggers.runOf("g", "1")).toMatchObject({ status: "pending", eventId: lateAgain.id });
  const next = bus.emit("custom.a", { pr: "1", n: 3 }, { source: "t" }) ?? NONE;
  store.triggers.finishRun("g", lateAgain.id, "done", 3000);
  store.jobs.claim("w", 2200);
  store.jobs.complete(store.jobs.byDedupe("trigger:g:1")?.id ?? "", "w");
  engine.consider(next, 4000);
  expect(store.jobs.byDedupe("trigger:g:1")).toMatchObject({ runAt: 5000, payload: { count: 1, eventId: next.id } });
});

test("without debounce a repeated dedupe key runs once, even after it finished, and retries after a failure", () => {
  const store = new Store();
  const worker = new JobWorker(store, {}, { now: () => 0 });
  const engine = new TriggerEngine(store, worker);
  store.triggers.replaceAll([
    triggerFromDef(triggerDef({ id: "once", when: "custom.a", dedupeKey: "{{ event.id }}", then: { uses: "event.emit" } })),
  ]);
  const bus = new EventBus(store);
  const e1 = bus.emit("custom.a", { id: "x" }, { source: "t" }) ?? NONE;
  const e2 = bus.emit("custom.a", { id: "x", again: 1 }, { source: "t" }) ?? NONE;
  const e3 = bus.emit("custom.a", { id: "x", again: 2 }, { source: "t" }) ?? NONE;
  expect(engine.consider(e1, 1)).toHaveLength(1);
  expect(engine.consider(e2, 2)).toEqual([]);
  expect(store.jobs.byDedupe("trigger:once:x")?.payload["eventId"]).toBe(e1.id);
  store.triggers.finishRun("once", e1.id, "done", 3);
  store.jobs.removeByDedupe("trigger:once:x");
  expect(engine.consider(e3, 4)).toEqual([]);
  store.triggers.finishRun("once", e1.id, "fail", 5);
  expect(engine.consider(e3, 6)).toHaveLength(1);
});

test("dedupe and rate limit suppressions are counted per trigger", () => {
  const store = new Store();
  const cap = captureTelemetry();
  const worker = new JobWorker(store, {}, { now: () => 10 });
  const engine = new TriggerEngine(store, worker, cap.telemetry);
  store.triggers.replaceAll([
    triggerFromDef(
      triggerDef({
        id: "once",
        when: ["custom.d"],
        dedupeKey: "{{ event.id }}",
        then: { uses: "event.emit", with: { event: "custom.out" } },
      }),
    ),
    triggerFromDef(
      triggerDef({ id: "slow", when: ["custom.r"], rateLimit: "1/m", then: { uses: "event.emit", with: { event: "custom.out" } } }),
    ),
  ]);
  const bus = new EventBus(store);
  const fresh = { id: "", name: "", key: null, payload: {}, source: "", createdAt: 0 };
  engine.consider(bus.emit("custom.d", { id: "1" }, { source: "t" }) ?? fresh, 10);
  engine.consider(bus.emit("custom.d", { id: "1", n: 2 }, { source: "t" }) ?? fresh, 11);
  engine.consider(bus.emit("custom.r", { n: 1 }, { source: "t" }) ?? fresh, 10);
  expect(store.triggers.countSince("slow", 0)).toBe(1);
  engine.consider(bus.emit("custom.r", { n: 2 }, { source: "t" }) ?? fresh, 20);
  const samples = cap.telemetry.metrics.snapshot().find((f) => f.name === "arise_trigger_suppressed_total")?.samples ?? [];
  expect(samples.map((s) => `${s.labels["trigger"] ?? ""}:${s.labels["reason"] ?? ""}=${String(s.value)}`).sort()).toEqual([
    "once:dedupe=1",
    "slow:rate_limit=1",
  ]);
  expect(cap.lines.map((l) => l.message)).toEqual(["trigger suppressed", "trigger suppressed"]);
});

test("a trigger on quest.completed matches on the pipeline and labels", () => {
  const store = new Store();
  const worker = new JobWorker(store, {}, { now: () => 10 });
  const engine = new TriggerEngine(store, worker);
  store.triggers.replaceAll([
    triggerFromDef(
      triggerDef({
        id: "synth",
        when: ["quest.completed"],
        match: { pipeline: "research", "labels.team": "support" },
        then: { uses: "event.emit", with: { event: "custom.out" } },
      }),
    ),
  ]);
  const life = new Lifecycle(store);
  const hit = life.createQuest(null, "a", "research", { labels: { team: "support" } });
  const wrongPipeline = life.createQuest(null, "b", "code", { labels: { team: "support" } });
  const wrongLabel = life.createQuest(null, "c", "research", { labels: { team: "other" } });
  for (const id of [hit, wrongPipeline, wrongLabel]) life.complete(id);
  const completed = store.events.recent(10).filter((e) => e.name === "quest.completed");
  const matched = completed.filter((e) => engine.consider(e, 10).length === 1).map((e) => e.payload["quest"]);
  expect(completed).toHaveLength(3);
  expect(matched).toEqual([hit]);
});
