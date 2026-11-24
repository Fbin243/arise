import { expect, test } from "bun:test";
import { WaitOptionsSchema } from "../registry/action-options.js";
import { tree } from "../test-support.js";
import { loadRegistries } from "../registry/validate.js";
import { standardLayers } from "../registry/load.js";
import { Store } from "../store/index.js";
import { Lifecycle } from "../lifecycle.js";
import { QuestExecutor } from "../quest-executor.js";
import { makeFakePorts } from "../__tests__/fakes.js";
import { parseConfig } from "../config.js";
import { bindWait } from "./wait-binding.js";
import { parse } from "yaml";
import { finishWaitResolution, offerWaitResolution } from "./wait-resolution.js";

test("inline waits reuse Trigger validation and do not accept old selectors", () => {
  const options = WaitOptionsSchema.parse(
    parse('triggers: [{ when: custom.ready, if: "event.ready == true", then: { uses: wait.resolve, with: { outcome: success } } }]'),
  );
  expect(WaitOptionsSchema.safeParse(options).success).toBe(true);
  expect(WaitOptionsSchema.safeParse({ ...options, until: { event: "custom.ready" } }).success).toBe(false);
  expect(WaitOptionsSchema.safeParse({ triggers: [{ ...options.triggers[0], if: "event.n + 1 == 2" }] }).success).toBe(false);
  expect(WaitOptionsSchema.safeParse({ triggers: [{ ...options.triggers[0], match: { ready: true } }] }).success).toBe(false);
});

test("waiting state, binding, cursor and scoped triggers roll back together and recovery keeps the token", async () => {
  const home = tree({
    "config.yaml": "configVersion: 1\n",
    "pipelines/p.yaml":
      "steps:\n  - id: w\n    uses: wait\n    with:\n      triggers: [{ when: custom.ready, then: { uses: wait.resolve, with: { outcome: success } } }]\n",
  });
  const store = new Store();
  const life = new Lifecycle(store);
  const fake = makeFakePorts();
  const pipeline = new QuestExecutor({
    store,
    life,
    ports: fake.ports,
    runtimeRegistry: fake.runtimeRegistry,
    channelSet: fake.channels,
    config: parseConfig(""),
    stopFileExists: () => false,
    registries: loadRegistries(standardLayers(home, null, "/nonexistent")),
  });
  const id = life.createQuest(null, "wait", "p");
  life.machine.step(id, "w", { type: "ready" });
  life.machine.step(id, "w", { type: "start" });
  const options = WaitOptionsSchema.parse(
    parse("triggers: [{ when: custom.ready, then: { uses: wait.resolve, with: { outcome: success } } }]"),
  );
  expect(() =>
    store.withTx(() => {
      bindWait(pipeline.engineDeps, { questId: id, stepId: "w" }, options);
      life.machine.step(id, "w", { type: "outcome", kind: "wait", detail: "waiting" });
      throw new Error("crash before commit");
    }),
  ).toThrow("crash before commit");
  expect(store.waits.forStep(id, "w")).toBeUndefined();
  expect(store.triggers.list()).toEqual([]);
  expect(life.machine.state(id, "w")).toBe("running");
  await pipeline.run(id);
  const binding = store.waits.forStep(id, "w");
  expect(binding).toBeDefined();
  await pipeline.advance(id);
  expect(store.waits.forStep(id, "w")).toEqual(binding);
  expect(store.triggers.list()).toHaveLength(1);
  const trigger = store.triggers.list()[0];
  const event = store.events.add({ name: "custom.ready", payload: { ready: true }, source: "test", key: "ready-key" });
  const token = binding?.token ?? "";
  const triggerId = trigger?.id ?? "";
  const eventId = event?.id ?? "";
  store.triggers.beginRun({ triggerId, eventId, dedupeKey: eventId, at: Date.now() });
  expect(store.waits.pending(token)).toBe(true);
  expect(await finishWaitResolution(pipeline.engineDeps, pipeline.definition(id), token)).toBe(false);
  expect(life.machine.state(id, "w")).toBe("waiting");
  store.triggers.finishRun(triggerId, eventId, "done", Date.now());
  expect(await finishWaitResolution(pipeline.engineDeps, pipeline.definition(id), token)).toBe(false);
  offerWaitResolution(store, { token, triggerId, eventId }, "success");
  expect(await finishWaitResolution(pipeline.engineDeps, pipeline.definition(id), token)).toBe(true);
  expect(await finishWaitResolution(pipeline.engineDeps, pipeline.definition(id), token)).toBe(false);
  expect(store.outputs.field(id, "w", "payload")).toEqual({ ready: true });
  expect(store.stepState.mark(id, "@quest", "last_event")).toEqual({
    name: "custom.ready",
    source: "test",
    key: "ready-key",
    payload: { ready: true },
  });
  store.close();
});
