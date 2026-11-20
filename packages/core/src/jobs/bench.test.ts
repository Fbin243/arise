import { expect, test } from "bun:test";
import { EventBus } from "../bus.js";
import { parseConfig } from "../config.js";
import { makeFakePorts } from "../__tests__/fakes.js";
import { Lifecycle } from "../lifecycle.js";
import { QuestExecutor } from "../quest-executor.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { Store } from "../store/index.js";
import { BOTS, tree } from "../test-support.js";
import { ActionRegistry } from "../actions/registry.js";
import { JOB_EVENT_MATCHED } from "./kinds.js";
import { Outbox } from "./outbox.js";
import { JobWorker } from "./worker.js";

const PIPELINE = [
  "steps:",
  "  - id: w",
  "    kind: wait",
  "    until: { event: custom.hit, match: { id: '{{item.id}}' } }",
  "  - { id: after, kind: notify, needs: [w], with: { text: done } }",
].join("\n");

test("1000 waiting quests match 100 events with p95 under 50ms including wait advance", async () => {
  const home = tree({ ...BOTS, "pipelines/p.yaml": PIPELINE });
  const store = new Store();
  const life = new Lifecycle(store);
  const bus = new EventBus(store);
  const fake = makeFakePorts();
  const registries = loadRegistries(standardLayers(home, null), {}, new ActionRegistry().sets());
  const pipeline = new QuestExecutor({
    store,
    life,
    ports: fake.ports,
    runtimeRegistry: fake.runtimeRegistry,
    channelSet: fake.channels,
    config: parseConfig(""),
    stopFileExists: () => false,
    registries,
    bus,
  });
  const repoId = store.repos.add("/repo", "repo");
  const ids: string[] = [];
  for (let i = 0; i < 1000; i++) {
    const id = life.createQuest(repoId, "wait", "p");
    store.facts.set(id, "item.id", String(i));
    ids.push(id);
    await pipeline.run(id);
  }
  expect(store.steps.list(ids[0] ?? "").find((s) => s.step_id === "w")?.status).toBe("wait");
  const worker = new JobWorker(
    store,
    {
      [JOB_EVENT_MATCHED]: async (job) => {
        const questId = job.payload["questId"];
        const stepId = job.payload["stepId"];
        if (typeof questId !== "string" || typeof stepId !== "string") return;
        if (life.machine.state(questId, stepId) === "waiting") life.machine.step(questId, stepId, { type: "matched" });
        await pipeline.advance(questId);
      },
    },
    { now: () => 1, batch: 200 },
  );
  const outbox = new Outbox(store, bus, worker);
  const samples: number[] = [];
  for (let n = 0; n < 100; n++) {
    const started = performance.now();
    bus.emit("custom.hit", { id: String(n) }, { source: "bench" });
    outbox.drain(1);
    await worker.tick(1);
    samples.push(performance.now() - started);
  }
  samples.sort((a, b) => a - b);
  const p95 = samples[Math.floor(samples.length * 0.95)] ?? 0;
  expect(store.steps.list(ids[0] ?? "").find((s) => s.step_id === "after")?.status).toBe("success");
  expect(store.quests.must(ids[0] ?? "").completed).toBe(1);
  expect(store.steps.list(ids[99] ?? "").find((s) => s.step_id === "w")?.status).toBe("success");
  expect(store.steps.list(ids[100] ?? "").find((s) => s.step_id === "w")?.status).toBe("wait");
  expect(p95).toBeLessThan(50);
}, 60_000);
