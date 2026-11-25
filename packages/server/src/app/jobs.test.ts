import { expect, test } from "bun:test";
import { CronSchema, EventBus, Store, WatcherFileSchema, WebhookSchema, lowerCron, lowerWatcher, lowerWebhook } from "@arise/core";
import { armScheduled, bindEngineJobs, compiledTriggers, createJobs, pumpEngine, reloadTriggers, type JobEngine } from "./jobs.js";

function host(store: Store, bus: EventBus): JobEngine & { ticks: string[]; advanced: string[] } {
  const jobs = createJobs(store, bus);
  const ticks: string[] = [];
  const advanced: string[] = [];
  const dispatcher = {
    tick: () => ticks.push("tick"),
    advance: async (id: string) => {
      advanced.push(id);
    },
    continueQuest: (id: string) => {
      ticks.push(`continue:${id}`);
    },
    enqueue: (id: string) => {
      ticks.push(`run:${id}`);
    },
  };
  const engine: JobEngine & { ticks: string[]; advanced: string[] } = {
    store,
    bus,
    worker: jobs.worker,
    outbox: jobs.outbox,
    cron: {
      armAll: () => ticks.push("arm"),
      fire: () => {
        ticks.push("cron");
        return { done: Promise.resolve() };
      },
      idle: async () => undefined,
    },
    watches: {
      records: { list: () => [] },
      claim: () => undefined,
      trigger: () => ticks.push("watch"),
      idle: async () => undefined,
    },
    life: {
      machine: {
        state: () => "waiting",
        step: () => {
          ticks.push("matched");
        },
      },
    },
    runtimes: () => [{ dispatcher }],
    runtimeFor: () => ({ dispatcher }),
    links: {
      stop: () => Promise.resolve(),
      runTrigger: () => Promise.resolve(),
      findCron: () => undefined,
      flowHost: () => {
        throw new Error("unused");
      },
      runtimeOf: () => {
        throw new Error("unused");
      },
    },
    ticks,
    advanced,
  };
  return engine;
}

test("createJobs wires worker, outbox and trigger compilation", () => {
  const store = new Store();
  const bus = new EventBus(store);
  const jobs = createJobs(store, bus);
  expect(jobs.worker.enqueue({ kind: "quest.run", payload: {} })).toBeDefined();
  const hook = lowerWebhook(
    WebhookSchema.parse({
      events: ["custom.a"],
      then: [{ uses: "event.emit", with: { event: "custom.b" } }],
    }),
    "h",
  );
  const cron = lowerCron(CronSchema.parse({ then: { uses: "pipeline.start", with: { pipeline: "p" } } }), "c");
  const watcher = lowerWatcher(
    WatcherFileSchema.parse({
      run: "w.py",
      emits: ["custom.a"],
      then: { uses: "event.emit", with: { event: "custom.b" } },
    }),
    "w",
  );
  expect(
    compiledTriggers([hook], [cron], [watcher])
      .map((r) => r.id)
      .sort(),
  ).toEqual(["cron:c", "watcher:w", "webhook:h", "webhook:h:0"]);
});

test("bindEngineJobs matches waiting steps without scanning every quest", async () => {
  const store = new Store();
  store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  store.subscriptions.add({ questId: "q", stepId: "w", eventName: "custom.a", matchExpr: { n: 1 }, cursor: 0 });
  const bus = new EventBus(store);
  const engine = host(store, bus);
  bindEngineJobs(engine);
  bus.emit("custom.a", { n: 1 }, { source: "t" });
  await engine.worker.tick();
  engine.worker.enqueue({ kind: "event.matched", payload: { questId: "q", stepId: "w" } });
  engine.worker.enqueue({ kind: "quest.timer", payload: { questId: "q" } });
  await engine.worker.tick();
  expect(engine.ticks).toContain("matched");
  expect(engine.ticks).toContain("continue:q");
  expect(engine.advanced).toContain("q");
});

test("reloadTriggers writes compiled rows and pumping only drains the worker", async () => {
  const store = new Store();
  const bus = new EventBus(store);
  const engine = host(store, bus);
  const cron = lowerCron(CronSchema.parse({ then: { uses: "pipeline.start", with: { pipeline: "p" } } }), "c");
  reloadTriggers(store, {
    webhooks: new Map(),
    cron: new Map([["c", { value: cron }]]),
    watchers: new Map(),
    triggers: new Map(),
  });
  expect(store.triggers.list().map((t) => t.id)).toEqual(["cron:c"]);
  armScheduled(engine);
  expect(await pumpEngine(engine)).toEqual([]);
  expect(engine.ticks).toContain("arm");
  expect(engine.ticks.filter((x) => x === "cron")).toEqual([]);
  expect(engine.store.triggers.get("cron:c")?.source).toBe("cron:c");
});

test("a quest timer claimed before the pause ends is rescheduled instead of dropped", async () => {
  const store = new Store();
  store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  const until = Date.now() + 60_000;
  store.stepState.setPause("q", { reason: "retry", step: "s", detail: "waiting for semaphore", until, at: 1, queued: true });
  const bus = new EventBus(store);
  const engine = host(store, bus);
  bindEngineJobs(engine);
  engine.worker.enqueue({ kind: "quest.timer", payload: { questId: "q", stepId: "s" }, runAt: until, dedupeKey: "quest.timer:q:s" });
  await engine.worker.tick(until);
  expect(engine.ticks).not.toContain("continue:q");
  expect(store.jobs.due(until).map((j) => [j.kind, j.runAt])).toEqual([["quest.timer", until]]);
  store.stepState.clearPause("q");
  await engine.worker.tick(until);
  expect(engine.ticks).toContain("continue:q");
  expect(store.jobs.due(until)).toEqual([]);
});

test("onMatched ignores incomplete payloads", async () => {
  const store = new Store();
  const bus = new EventBus(store);
  const engine = host(store, bus);
  bindEngineJobs(engine);
  engine.worker.enqueue({ kind: "event.matched", payload: { questId: 1 } });
  engine.worker.enqueue({ kind: "quest.timer", payload: {} });
  await engine.worker.tick();
  expect(engine.advanced).toEqual([]);
});

test("handler.retry republishes the stored event", async () => {
  const store = new Store();
  const bus = new EventBus(store);
  const engine = host(store, bus);
  bindEngineJobs(engine);
  const seen: string[] = [];
  bus.on("custom.a", (e) => seen.push(e.name));
  const event = bus.emit("custom.a", { n: 1 }, { source: "t" });
  expect(event).toBeDefined();
  engine.worker.enqueue({ kind: "handler.retry", payload: { eventId: event?.id } });
  await engine.worker.tick();
  expect(seen).toContain("custom.a");
});

test("armScheduled enqueues pending trigger runs", () => {
  const store = new Store();
  const bus = new EventBus(store);
  const engine = host(store, bus);
  store.triggers.replaceAll([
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
  store.triggers.beginRun({ triggerId: "vip", eventId: "e1", dedupeKey: "k", at: 1 });
  armScheduled(engine, 10);
  expect(store.jobs.due(10).some((j) => j.kind === "trigger.run")).toBe(true);
});

test("job handlers advance, run and watch, and armScheduled re-arms active watches", async () => {
  const store = new Store();
  const bus = new EventBus(store);
  const engine = host(store, bus);
  const inst = { id: "w1", status: "active", lastRunAt: null as number | null, everyMs: 1000 };
  const later = { id: "w2", status: "active", lastRunAt: 1, everyMs: 5 };
  engine.watches.claim = (id: string) => (id === "w1" ? inst : undefined);
  engine.watches.records.list = () => [inst, later];
  bindEngineJobs(engine);
  engine.worker.enqueue({ kind: "quest.advance", payload: { questId: "q" } });
  engine.worker.enqueue({ kind: "quest.run", payload: { questId: "q" } });
  engine.worker.enqueue({ kind: "quest.advance", payload: {} });
  engine.worker.enqueue({ kind: "cron.run", payload: {} });
  engine.worker.enqueue({ kind: "watch.run", payload: { instanceId: "w1" } });
  engine.worker.enqueue({ kind: "watch.run", payload: { instanceId: "gone" } });
  await engine.worker.tick();
  expect(engine.advanced).toContain("q");
  expect(engine.ticks).toContain("run:q");
  expect(engine.ticks.filter((x) => x === "watch")).toHaveLength(1);
  armScheduled(engine, 10);
  expect(store.jobs.due(10).some((j) => j.kind === "watch.run")).toBe(true);
});

test("a job that can never run is kept as a failed row and announced on the bus", async () => {
  const store = new Store();
  const bus = new EventBus(store);
  const jobs = createJobs(store, bus);
  const id = jobs.worker.enqueue({ kind: "mystery", payload: { a: 1 }, runAt: 0 });
  await jobs.worker.tick(1);
  expect(store.jobs.get(id ?? "")).toMatchObject({ failed: 1, lastError: "unknown kind mystery" });
  const [event] = store.events.bus(["arise.job.failed"], 0);
  expect(event?.payload).toMatchObject({ job: id, kind: "mystery", error: "unknown kind mystery" });
});

test("a wait resolution for a quest whose pipeline is gone terminates it and does not retry", async () => {
  const store = new Store();
  store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "removed", at: 1 });
  const binding = store.waits.create({ questId: "q", stepId: "w", cursor: 0, watch: {} });
  const bus = new EventBus(store);
  const engine = host(store, bus);
  const terminated: string[] = [];
  engine.links.runtimeOf = () =>
    ({
      dispatcher: {
        busy: () => false,
        terminateIfPipelineGone: (id: string) => {
          terminated.push(id);
          return true;
        },
      },
      pipeline: {
        engineDeps: undefined,
        definition: () => {
          throw new Error("unknown pipeline removed");
        },
      },
    }) as never;
  bindEngineJobs(engine);
  engine.worker.enqueue({ kind: "wait.resolve", payload: { token: binding.token } });
  await engine.worker.tick();
  expect(terminated).toEqual(["q"]);
  expect(store.jobs.failed()).toEqual([]);
});
