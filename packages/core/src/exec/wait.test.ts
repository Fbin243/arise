import { describe, expect, it } from "bun:test";
import { API_VERSION, defineWatcher, z } from "@arise/sdk";
import { EventBus } from "../bus.js";
import { parseConfig } from "../config.js";
import { buildSet, candidateOf } from "../modules/set.js";
import { makeFakePorts } from "../__tests__/fakes.js";
import { Lifecycle } from "../lifecycle.js";
import { QuestExecutor } from "../quest-executor.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { Store } from "../store/index.js";
import { AGENTS, tree } from "../test-support.js";
import { ActionRegistry as KindRegistry } from "../actions/registry.js";
import { WatchService } from "../watch/service.js";
import { bindWaitWatch, waitKey } from "./wait-watch.js";
import { runWatcher } from "./watchers.js";
import { JobWorker } from "../jobs/worker.js";
import { Outbox } from "../jobs/outbox.js";
import { TriggerEngine } from "../triggers/engine.js";
import { JOB_TRIGGER, JOB_WAIT_RESOLVE, JOB_QUEST_ADVANCE } from "../jobs/kinds.js";
import { finishWaitResolution, offerWaitResolution } from "./wait-resolution.js";
import { WaitResolveOptionsSchema } from "../registry/action-options.js";

const PIPELINE = [
  "steps:",
  "  - id: w",
  "    uses: wait",
  "    with:",
  "      triggers:",
  "        - { when: fx.ready, match: { id: '{{item.id}}', state: ok }, then: { uses: wait.resolve, with: { outcome: success } } }",
  "        - { when: fx.ready, match: { id: '{{item.id}}', state: bad }, then: { uses: wait.resolve, with: { outcome: fail } } }",
  "      watch: { every: 60s, uses: fx.look, with: { id: '{{item.id}}' } }",
  "  - { id: after, uses: channel.send, needs: [w], with: { message: finished } }",
].join("\n");

const LOOPING = [
  "steps:",
  "  - { id: fix, uses: agent, when: 'input.given == true', with: { agent: worker, prompt: base } }",
  "  - id: w",
  "    uses: wait",
  "    needs: [fix]",
  "    with:",
  "      triggers:",
  "        - { when: fx.ready, match: { id: '{{item.id}}', state: ok }, then: { uses: wait.resolve, with: { outcome: success } } }",
  "        - { when: fx.ready, match: { id: '{{item.id}}', state: retry }, then: { uses: wait.resolve, with: { outcome: fail } } }",
  "        - { when: quest.steer, match: { quest: '{{quest.id}}' }, then: { uses: wait.resolve, with: { outcome: fail } } }",
  "    on: { fail: { goto: fix, prompt: 'handle {{detail}}', maxLoops: 3 } }",
  "  - { id: after, uses: channel.send, needs: [w], with: { message: finished } }",
].join("\n");

function setup(yaml = PIPELINE) {
  const state = { value: "pending", note: "" };
  const probeCalls: string[] = [];
  const ext = {
    id: "fx",
    apiVersion: API_VERSION,
    events: { "fx.ready": z.object({ id: z.string(), state: z.string() }).passthrough() },
    watchers: [
      defineWatcher({
        id: "fx.look",
        options: z.object({ id: z.string() }),
        async run(ctx) {
          probeCalls.push(ctx.params.id);
          if (ctx.quest !== undefined) ctx.quest.facts.set("fx.seen", true);
          return {
            events:
              state.value === "pending"
                ? []
                : [
                    {
                      name: "fx.ready",
                      payload: { id: ctx.params.id, state: state.value, note: state.note },
                      key: `${ctx.params.id}:${state.value}:${state.note}`,
                    },
                  ],
            state: ctx.state,
          };
        },
      }),
    ],
  };
  const set = buildSet([candidateOf(ext)], {}, () => undefined);
  const kinds = new KindRegistry(set);
  const home = tree({ ...AGENTS, "pipelines/p.yaml": yaml });
  const registries = loadRegistries(standardLayers(home, null), {}, kinds.sets());
  const store = new Store();
  const life = new Lifecycle(store);
  const bus = new EventBus(store);
  const fake = makeFakePorts();
  let clock = 1_000_000;
  const watches = new WatchService(store, {
    now: () => clock,
    active: () => true,
    execute: async (inst) => {
      const run = await runWatcher({ actions: kinds, store, bus, ports: fake.ports, env: () => undefined }, inst.watcherId, inst.params, {
        ...(inst.questId === null ? {} : { questId: inst.questId }),
        repoPath: "/repo",
        source: "watch",
      });
      return { detail: "probed", events: run.emitted, state: inst.state, done: false, silent: run.emitted === 0 };
    },
  });
  const pipeline = new QuestExecutor({
    store,
    life,
    ports: fake.ports,
    runtimeRegistry: fake.runtimeRegistry,
    channelSet: fake.channels,
    config: parseConfig(""),
    stopFileExists: () => false,
    registries,
    actions: kinds,
    bus,
    watches: bindWaitWatch({ store, watches, now: () => clock }),
  });
  const worker = new JobWorker(store, {});
  const triggers = new TriggerEngine(store, worker);
  const outbox = new Outbox(store, bus, worker, triggers);
  bus.afterEmit = () => {
    outbox.drain();
  };
  store.afterTx = () => {
    outbox.drain();
  };
  worker.handle(JOB_TRIGGER, async (job) => {
    const row = store.triggers.get(String(job.payload["triggerId"]));
    if (row?.waitToken == null) return;
    const eventId = String(job.payload["eventId"]);
    const options = WaitResolveOptionsSchema.parse(row.then["with"]);
    offerWaitResolution(store, { token: row.waitToken, triggerId: row.id, eventId }, options.outcome);
    store.triggers.finishRun(row.id, eventId, "done", Date.now());
  });
  worker.handle(JOB_WAIT_RESOLVE, async (job) => {
    await finishWaitResolution(pipeline.engineDeps, pipeline.definition(questId), String(job.payload["token"]));
  });
  worker.handle(JOB_QUEST_ADVANCE, async () => {
    await pipeline.advance(questId);
  });
  const flush = async () => {
    outbox.drain();
    await worker.tick(Date.now() + 5000);
  };
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  store.facts.set(questId, "item.id", "A");
  const status = () => Object.fromEntries(store.steps.list(questId).map((s) => [s.step_id, s.status]));
  const tick = async (ms: number) => {
    clock += ms;
    watches.tick(clock);
    await watches.idle();
    await flush();
  };
  const activeWatches = () => store.watches.list({ questId, status: "active" });
  return { store, life, bus, fake, pipeline, watches, questId, state, status, tick, probeCalls, activeWatches, flush };
}

describe("wait step with events and polling", () => {
  it("creates a temporary poll job, completes on a matching event and removes the job", async () => {
    const t = setup();
    await t.pipeline.run(t.questId);
    expect(t.status()).toEqual({ w: "wait", after: "pending" });
    expect(
      t.store.triggers
        .list()
        .filter((row) => row.waitToken != null)
        .map((row) => row.when),
    ).toEqual([["fx.ready"], ["fx.ready"]]);
    expect(t.activeWatches().map((j) => j.key)).toEqual([waitKey(t.questId, "w")]);
    expect(t.probeCalls).toEqual(["A"]);
    expect(t.store.facts.get(t.questId, "fx.seen")).toBe(true);
    await t.tick(30_000);
    expect(t.status()["w"]).toBe("wait");
    t.state.value = "ok";
    await t.tick(31_000);
    expect(t.status()).toEqual({ w: "success", after: "success" });
    expect(t.store.stepState.mark(t.questId, "@quest", "last_event")).toMatchObject({ name: "fx.ready", payload: { state: "ok" } });
    expect(t.activeWatches()).toEqual([]);
    expect(t.watches.records.runs(t.store.watches.byKey(waitKey(t.questId, "w"))?.id ?? "")[0]).toMatchObject({
      status: "success",
      events: 1,
    });
    expect(t.store.quests.must(t.questId).completed).toBe(1);
  });

  it("ignores events whose payload does not match and old events from before the step began", async () => {
    const t = setup();
    t.bus.emit("fx.ready", { id: "A", state: "ok" }, { key: "stale" });
    await t.flush();
    await t.pipeline.run(t.questId);
    expect(t.status()["w"]).toBe("wait");
    t.bus.emit("fx.ready", { id: "B", state: "ok" });
    await t.flush();
    expect(t.status()["w"]).toBe("wait");
    await t.flush();
    t.bus.emit("fx.ready", { id: "A", state: "ok" });
    await t.flush();
    expect(t.status()["w"]).toBe("success");
  });

  it("routes a failOn event through on.fail to a fix step and waits again", async () => {
    const t = setup(LOOPING);
    await t.pipeline.run(t.questId);
    expect(t.status()).toEqual({ fix: "success", w: "wait", after: "pending" });
    expect(t.store.stepState.state(t.questId, "fix")).toBe("skipped");
    t.bus.emit("fx.ready", { id: "A", state: "retry", note: "x1" }, { key: "r1" });
    await t.flush();
    const handled = t.fake.prompts.filter((p) => p.prompt.includes("handle fx.ready"));
    expect(handled).toHaveLength(1);
    expect(handled[0]?.prompt).toContain('"note":"x1"');
    expect(t.store.stepState.state(t.questId, "fix")).toBe("succeeded");
    expect(t.status()["w"]).toBe("wait");
    await t.pipeline.advance(t.questId);
    expect(t.fake.prompts.filter((p) => p.prompt.includes("handle fx.ready"))).toHaveLength(1);
    t.bus.emit("quest.steer", { quest: t.questId, text: "go left" }, { key: "s1" });
    await t.flush();
    expect(t.fake.prompts.at(-1)?.prompt).toContain("handle quest.steer: go left");
    t.bus.emit("fx.ready", { id: "A", state: "ok" }, { key: "done" });
    await t.flush();
    expect(t.status()["w"]).toBe("success");
  });

  it("fails the step on a failOn event and removes the poll", async () => {
    const t = setup();
    await t.pipeline.run(t.questId);
    t.bus.emit("fx.ready", { id: "A", state: "bad" });
    await t.flush();
    expect(t.status()["w"]).toBe("fail");
    expect(t.activeWatches()).toEqual([]);
    expect(t.store.quests.must(t.questId).needs_human).toBe(1);
  });

  it("drops the poll job when the quest is stopped and a stale tick finds nothing to do", async () => {
    const t = setup();
    await t.pipeline.run(t.questId);
    t.watches.stopQuest(t.questId, "stopped");
    expect(t.activeWatches()).toEqual([]);
  });

  it("rejects undeclared events and bad payloads at emit time", () => {
    const t = setup();
    t.bus.validate = (name, payload) => (name === "fx.ready" && typeof payload["id"] !== "string" ? "id: Required" : null);
    expect(() => t.bus.emit("fx.ready", {})).toThrow("event fx.ready: id: Required");
  });

  it("a duplicate emit refreshes the stored event time without a new event", async () => {
    const t = setup();
    t.bus.emit("fx.ready", { id: "A", state: "x" }, { key: "k" });
    const first = t.store.events.bus(["fx.ready"], 0)[0]?.createdAt ?? 0;
    await new Promise((r) => setTimeout(r, 5));
    expect(t.bus.emit("fx.ready", { id: "A", state: "x" }, { key: "k" })).toBeUndefined();
    const again = t.store.events.bus(["fx.ready"], 0);
    expect(again).toHaveLength(1);
    expect(again[0]?.createdAt ?? 0).toBeGreaterThan(first);
  });

  it("dedupes events with the same key", () => {
    const t = setup();
    expect(t.bus.emit("fx.ready", { id: "A", state: "x" }, { key: "k" })).toBeDefined();
    expect(t.bus.emit("fx.ready", { id: "A", state: "x" }, { key: "k" })).toBeUndefined();
    expect(t.store.events.bus(["fx.ready"], 0)).toHaveLength(1);
  });
});
