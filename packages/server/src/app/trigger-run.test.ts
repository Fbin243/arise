import { expect, jest, test } from "bun:test";
import { ActionRegistry, EventBus, Store } from "@arise/core";
import { createJobs } from "./jobs.js";
import { runTriggerThen } from "./trigger-run.js";

test("unknown triggers and rate limits skip then execution", async () => {
  const store = new Store();
  const bus = new EventBus(store);
  createJobs(store, bus);
  const event = bus.emit("custom.a", { n: 1 }, { source: "t" });
  if (event === undefined) throw new Error("event");
  const engine = {
    store,
    bus,
    config: {
      baseActions: {
        must: () => {
          throw new Error("should not run");
        },
      },
      repos: new Map(),
      runtimes: () => [],
    },
    home: null,
    env: () => undefined,
    ports: { script: { run: async () => ({ stdout: "", stderr: "", exitCode: 0 }) } },
  };
  const skipped = await runTriggerThen(engine as never, "missing", event);
  expect(skipped.detail).toContain("unknown trigger");
  store.triggers.replaceAll([
    {
      id: "vip",
      source: "yaml",
      when: ["custom.a"],
      ifExpr: null,
      filterScript: null,
      dedupeKey: null,
      debounceMs: null,
      rateLimit: "1/m",
      concurrency: null,
      then: { uses: "event.emit", with: { event: "custom.b" } },
    },
  ]);
  store.triggers.beginRun({ triggerId: "vip", eventId: "old", dedupeKey: "old", at: Date.now() });
  const limited = await runTriggerThen(engine as never, "vip", event);
  expect(limited.detail).toBe("rate limited");
});

test("filterScript transforms payload, skips silent, and retries failures", async () => {
  const store = new Store();
  const bus = new EventBus(store);
  const engine = {
    store,
    bus,
    config: { baseActions: new ActionRegistry(), repos: new Map(), runtimes: () => [] },
    home: "/tmp",
    env: () => undefined,
    ports: {
      script: {
        run: async (a: { input: string }) => {
          const req = JSON.parse(a.input) as { event: Record<string, unknown> };
          if (req.event["drop"] === true) return { stdout: "[SILENT]", stderr: "", exitCode: 0 };
          if (req.event["boom"] === true) return { stdout: "", stderr: "nope", exitCode: 1 };
          return { stdout: JSON.stringify({ payload: { n: req.event["n"] } }), stderr: "", exitCode: 0 };
        },
      },
    },
  };
  const row = {
    id: "f",
    source: "yaml",
    when: ["custom.a"],
    ifExpr: null,
    filterScript: "f.ts",
    dedupeKey: null,
    debounceMs: null,
    rateLimit: null,
    concurrency: null,
    then: { uses: "event.emit", with: { event: "custom.out", payload: { n: "{{ payload.n }}" } } },
  };
  store.triggers.replaceAll([row]);
  const drop = bus.emit("custom.a", { drop: true }, { source: "t" });
  if (drop === undefined) throw new Error("drop");
  expect(await runTriggerThen(engine as never, "f", drop)).toMatchObject({ detail: "filtered", events: 0 });
  const boom = bus.emit("custom.a", { boom: true }, { source: "t" });
  if (boom === undefined) throw new Error("boom");
  await expect(runTriggerThen(engine as never, "f", boom)).rejects.toThrow("exit 1");
  const ok = bus.emit("custom.a", { n: "9" }, { source: "t" });
  if (ok === undefined) throw new Error("ok");
  expect(await runTriggerThen(engine as never, "f", ok)).toMatchObject({ events: 1 });
  expect(store.events.bus(["custom.out"], 0).map((e) => e.payload["n"])).toEqual(["9"]);
});

test("a trigger whose filter script blocks for ten minutes keeps its concurrency hold until it finishes", async () => {
  const store = new Store();
  const bus = new EventBus(store);
  let release: () => void = () => undefined;
  const open = new Promise<void>((resolve) => {
    release = resolve;
  });
  const engine = {
    store,
    bus,
    config: { baseActions: new ActionRegistry(), repos: new Map(), runtimes: () => [] },
    home: "/tmp",
    env: () => undefined,
    ports: {
      script: {
        run: async () => {
          await open;
          return { stdout: "[SILENT]", stderr: "", exitCode: 0 };
        },
      },
    },
  };
  store.triggers.replaceAll([
    {
      id: "slow",
      source: "yaml",
      when: ["custom.a"],
      ifExpr: null,
      filterScript: "f.ts",
      dedupeKey: null,
      debounceMs: null,
      rateLimit: null,
      concurrency: 1,
      then: { uses: "event.emit", with: { event: "custom.out" } },
    },
  ]);
  const event = bus.emit("custom.a", {}, { source: "t" });
  if (event === undefined) throw new Error("event");
  jest.useFakeTimers();
  try {
    const run = runTriggerThen(engine as never, "slow", event);
    for (let i = 0; i < 60; i++) {
      jest.advanceTimersByTime(10_000);
      for (let n = 0; n < 20; n++) await Promise.resolve();
      expect(store.semaphores.held("trigger:slow", Date.now())).toBe(1);
    }
    release();
    jest.useRealTimers();
    expect(await run).toMatchObject({ detail: "filtered" });
    expect(store.semaphores.held("trigger:slow", Date.now())).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});
