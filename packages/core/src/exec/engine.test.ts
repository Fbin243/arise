import { describe, expect, it } from "bun:test";
import { parseConfig } from "../config.js";
import { makeFakePorts } from "../__tests__/fakes.js";
import { Lifecycle } from "../lifecycle.js";
import { QuestExecutor } from "../quest-executor.js";
import { ancestorsOf, dependentsOf } from "./graph.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { Store } from "../store/index.js";
import { AGENTS, tree } from "../test-support.js";
import { PipelineSchema } from "../registry/schemas/pipeline.js";

function setup(pipeline: string, yaml: string, opts: Parameters<typeof makeFakePorts>[0] = {}) {
  const home = tree({ ...AGENTS, [`pipelines/${pipeline}.yaml`]: yaml });
  const registries = loadRegistries(standardLayers(home, null));
  const store = new Store();
  const life = new Lifecycle(store);
  const fake = makeFakePorts(opts);
  let inFlight = 0;
  let peak = 0;
  const run = fake.agent.runAgent.bind(fake.agent);
  fake.agent.runAgent = async (a) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setImmediate(r));
    inFlight--;
    return run(a);
  };
  const engine = new QuestExecutor({
    store,
    life,
    ports: fake.ports,
    runtimeRegistry: fake.runtimeRegistry,
    channelSet: fake.channels,
    config: parseConfig(""),
    stopFileExists: () => false,
    registries,
  });
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", pipeline);
  const status = () => Object.fromEntries(store.steps.list(questId).map((s) => [s.step_id, s.status]));
  return { store, life, fake, engine, questId, status, peak: () => peak };
}

describe("dag engine", () => {
  it("runs ready read-only steps in parallel", async () => {
    const ctx = setup(
      "fan",
      [
        "steps:",
        "  - id: a",
        "    uses: agent",
        "    with:",
        "      prompt: look",
        "      agent: scout",
        "  - id: b",
        "    uses: agent",
        "    with:",
        "      prompt: judge",
        "      agent: judge",
        "  - id: c",
        "    needs:",
        "      - a",
        "      - b",
        "    uses: agent",
        "    with:",
        "      prompt: build {{title}}",
        "      agent: worker",
      ].join("\n"),
    );
    await ctx.engine.run(ctx.questId);
    expect(ctx.status()).toEqual({ a: "success", b: "success", c: "success" });
    expect(ctx.peak()).toBe(2);
    expect(ctx.fake.prompts.at(-1)).toEqual({ agent: "worker", prompt: "build do it" });
    const q = ctx.store.quests.must(ctx.questId);
    expect(q.completed).toBe(1);
    expect(q.stage).toBe("done");
  });

  it("never runs worktree-write steps together", async () => {
    const ctx = setup(
      "writers",
      [
        "steps:",
        "  - id: a",
        "    uses: agent",
        "    with:",
        "      prompt: one",
        "      agent: worker",
        "  - id: b",
        "    uses: agent",
        "    with:",
        "      prompt: two",
        "      agent: second",
      ].join("\n"),
    );
    await ctx.engine.run(ctx.questId);
    expect(ctx.status()).toEqual({ a: "success", b: "success" });
    expect(ctx.peak()).toBe(1);
  });

  it("loops back through goto and blocks a failure without a rule", async () => {
    const ctx = setup(
      "loop",
      [
        "steps:",
        "  - id: build",
        "    uses: agent",
        "    with:",
        "      prompt: build",
        "      agent: worker",
        "  - id: check",
        "    needs:",
        "      - build",
        "    uses: script",
        "    with:",
        "      shell: check {{branch}}",
        "    on:",
        "      fail:",
        "        goto: build",
        "        prompt: fix {{detail}}",
        "  - id: lint",
        "    needs:",
        "      - check",
        "    uses: script",
        "    with:",
        "      shell: lint {{branch}}",
      ].join("\n"),
      { shellResults: [false, true, false] },
    );
    await ctx.engine.run(ctx.questId);
    expect(ctx.fake.prompts.map((p) => p.prompt)).toEqual(["build", "fix tests failed"]);
    expect(ctx.status()).toEqual({ build: "success", check: "success", lint: "fail" });
    expect(ctx.store.quests.must(ctx.questId).needs_human_reason).toBe("lint fail: tests failed");
  });

  it("parks on an approval gate until approved", async () => {
    const ctx = setup(
      "gated",
      [
        "steps:",
        "  - id: gate",
        "    uses: approval",
        "    with:",
        "      message: ship {{title}}?",
        "  - id: tell",
        "    needs:",
        "      - gate",
        "    uses: channel.send",
        "    with:",
        "      message: done",
      ].join("\n"),
    );
    await ctx.engine.run(ctx.questId);
    expect(ctx.status()).toEqual({ gate: "wait", tell: "pending" });
    await ctx.engine.advance(ctx.questId);
    expect(ctx.status()["gate"]).toBe("wait");
    expect(await ctx.engine.signal(ctx.questId, { kind: "decide", choice: "answer", note: "x" })).toMatchObject({ ok: false });
    expect(await ctx.engine.signal(ctx.questId, { kind: "decide", choice: "approve" })).toEqual({ ok: true, rerun: false });
    expect(ctx.status()).toEqual({ gate: "success", tell: "success" });
    expect(ctx.fake.notes.map((n) => n.text)).toEqual(["ship do it?", "done"]);
    expect(ctx.store.quests.must(ctx.questId).completed).toBe(1);
  });

  it("renders facts into templates", async () => {
    const ctx = setup(
      "facts",
      "steps:\n  - id: a\n    uses: agent\n    with:\n      prompt: see {{note.text}} {{missing.fact|title}}\n      agent: scout\n",
    );
    ctx.store.facts.set(ctx.questId, "note.text", "hello");
    await ctx.engine.run(ctx.questId);
    expect(ctx.fake.prompts[0]?.prompt).toBe("see hello do it");
  });

  it("computes ancestors and dependents", () => {
    const def = PipelineSchema.parse({
      id: "x",
      description: "",
      enabled: true,
      steps: ["a", "b", "c", "d"].map((id, i) => ({
        id,
        uses: "channel.send",
        needs: i === 0 ? [] : [["a", "b", "c", "d"][i - 1] ?? ""],
        with: {},
        on: {},
      })),
    });
    expect(dependentsOf(def, "b")).toEqual(["b", "c", "d"]);
    expect(ancestorsOf(def, "c").sort()).toEqual(["a", "b"]);
  });
});
