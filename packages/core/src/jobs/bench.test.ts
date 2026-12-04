import { expect, test } from "bun:test";
import { EventBus } from "../bus.js";
import { parseConfig } from "../config.js";
import { makeFakePorts } from "../__tests__/fakes.js";
import { Lifecycle } from "../lifecycle.js";
import { QuestExecutor } from "../quest-executor.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { Store } from "../store/index.js";
import { AGENTS, tree } from "../test-support.js";
import { ActionRegistry } from "../actions/registry.js";
import { JOB_TRIGGER, JOB_WAIT_RESOLVE, JOB_QUEST_ADVANCE } from "./kinds.js";
import { Outbox } from "./outbox.js";
import { JobWorker } from "./worker.js";
import { TriggerEngine } from "../triggers/engine.js";
import { offerWaitResolution, finishWaitResolution } from "../exec/wait-resolution.js";

const PIPELINE = [
  "steps:",
  "  - id: w",
  "    uses: wait",
  "    with:",
  "      triggers:",
  "        - when: custom.hit",
  "          match:",
  '            id: "{{item.id}}"',
  "          then:",
  "            uses: wait.resolve",
  "            with:",
  "              outcome: success",
  "  - id: after",
  "    needs:",
  "      - w",
  "    uses: channel.send",
  "    with:",
  "      message: done",
].join("\n");

test("1000 waiting quests match 100 events with p95 under 200ms including wait advance", async () => {
  const home = tree({ ...AGENTS, "pipelines/p.yaml": PIPELINE });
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
  const worker = new JobWorker(store, {}, { batch: 200 });
  worker.handle(JOB_TRIGGER, async (job) => {
    const row = store.triggers.get(String(job.payload["triggerId"]));
    if (row?.waitToken == null) return;
    const eventId = String(job.payload["eventId"]);
    offerWaitResolution(store, { token: row.waitToken, triggerId: row.id, eventId }, "success");
    store.triggers.finishRun(row.id, eventId, "done", Date.now());
  });
  worker.handle(JOB_WAIT_RESOLVE, async (job) => {
    const token = String(job.payload["token"]);
    const binding = store.waits.get(token);
    if (binding !== undefined) await finishWaitResolution(pipeline.engineDeps, pipeline.definition(binding.questId), token);
  });
  worker.handle(JOB_QUEST_ADVANCE, async (job) => {
    await pipeline.advance(String(job.payload["questId"]));
  });
  const outbox = new Outbox(store, bus, worker, new TriggerEngine(store, worker));
  const samples: number[] = [];
  for (let n = 0; n < 100; n++) {
    const started = performance.now();
    bus.emit("custom.hit", { id: String(n) }, { source: "bench" });
    outbox.drain();
    await worker.tick(Date.now() + 1000);
    samples.push(performance.now() - started);
  }
  samples.sort((a, b) => a - b);
  const p95 = samples[Math.floor(samples.length * 0.95)] ?? 0;
  expect(store.steps.list(ids[0] ?? "").find((s) => s.step_id === "after")?.status).toBe("success");
  expect(store.quests.must(ids[0] ?? "").completed).toBe(1);
  expect(store.steps.list(ids[99] ?? "").find((s) => s.step_id === "w")?.status).toBe("success");
  expect(store.steps.list(ids[100] ?? "").find((s) => s.step_id === "w")?.status).toBe("wait");
  expect(p95).toBeLessThan(200);
}, 60_000);
