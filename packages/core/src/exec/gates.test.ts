import { describe, expect, it } from "bun:test";
import { parseConfig } from "../config.js";
import { makeFakePorts } from "../__tests__/fakes.js";
import { Lifecycle } from "../lifecycle.js";
import { QuestExecutor } from "../quest-executor.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { startsOf } from "../script/protocol.js";
import { Store } from "../store/index.js";
import { AGENTS, tree } from "../test-support.js";

function setup(yaml: string, opts: Parameters<typeof makeFakePorts>[0] = {}, config = "") {
  const home = tree({ ...AGENTS, "pipelines/p.yaml": yaml });
  const registries = loadRegistries(standardLayers(home, null));
  const store = new Store();
  const life = new Lifecycle(store);
  const fake = makeFakePorts(opts);
  const engine = new QuestExecutor({
    store,
    life,
    ports: fake.ports,
    runtimeRegistry: fake.runtimeRegistry,
    channelSet: fake.channels,
    config: parseConfig(config),
    stopFileExists: () => false,
    registries,
  });
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const status = () => Object.fromEntries(store.steps.list(questId).map((s) => [s.step_id, s.status]));
  return { store, fake, engine, questId, status };
}

const GATE = [
  "steps:",
  "  - id: draft",
  "    uses: agent",
  "    with:",
  "      prompt: draft",
  "      agent: worker",
  "  - id: gate",
  "    needs:",
  "      - draft",
  "    uses: approval",
  "    with:",
  "      message: ok?",
  "    on:",
  "      revise:",
  "        goto: draft",
  '        prompt: "revise: {{detail}}"',
  "        maxLoops: 2",
  "        exhausted: too many revisions",
  "  - id: ship",
  "    needs:",
  "      - gate",
  "    uses: channel.send",
  "    with:",
  "      message: shipped",
].join("\n");

describe("approval feedback", () => {
  it("sends the quest back to the goto step with the feedback text", async () => {
    const ctx = setup(GATE);
    await ctx.engine.run(ctx.questId);
    expect(ctx.status()).toMatchObject({ draft: "success", gate: "wait" });
    expect(await ctx.engine.signal(ctx.questId, { kind: "message", text: "add rollback" })).toEqual({ ok: true, rerun: false });
    expect(ctx.fake.prompts.map((p) => p.prompt)).toEqual(["draft", "revise: add rollback"]);
    expect(ctx.status()).toMatchObject({ draft: "success", gate: "wait", ship: "pending" });
    expect(await ctx.engine.signal(ctx.questId, { kind: "decide", choice: "approve" })).toEqual({ ok: true, rerun: false });
    expect(ctx.status()).toMatchObject({ gate: "success", ship: "success" });
  });

  it("blocks after maxLoops revisions of the same gate", async () => {
    const ctx = setup(GATE);
    await ctx.engine.run(ctx.questId);
    for (const text of ["a", "b", "c"]) await ctx.engine.signal(ctx.questId, { kind: "message", text });
    const q = ctx.store.quests.must(ctx.questId);
    expect(q.needs_human).toBe(1);
    expect(q.needs_human_reason).toBe("too many revisions");
    expect(ctx.store.stepState.loopCount(ctx.questId, "gate", "revise")).toBe(3);
  });

  it("still reads the v1 changes key as revise", async () => {
    const ctx = setup(GATE.replace("on: { revise:", "on: { changes:"));
    await ctx.engine.run(ctx.questId);
    expect(await ctx.engine.signal(ctx.questId, { kind: "message", text: "more" })).toEqual({ ok: true, rerun: false });
    expect(ctx.fake.prompts.map((p) => p.prompt)).toEqual(["draft", "revise: more"]);
    expect(ctx.store.stepState.loopCount(ctx.questId, "gate", "revise")).toBe(1);
  });

  it("records the approval decision as a transition and an approved event", async () => {
    const ctx = setup(GATE);
    await ctx.engine.run(ctx.questId);
    expect(ctx.store.stepState.state(ctx.questId, "gate")).toBe("needs_human");
    await ctx.engine.signal(ctx.questId, { kind: "decide", choice: "approve" });
    expect(ctx.store.stepState.state(ctx.questId, "gate")).toBe("succeeded");
    expect(
      ctx.store.transitions
        .list(ctx.questId)
        .filter((t) => t.stepId === "gate")
        .map((t) => t.event),
    ).toEqual(["reset:restart", "ready", "start", "outcome:wait", "decided:success"]);
    const events = ctx.store.questEvents.list(ctx.questId).map((e) => [e.kind, e.detail]);
    expect(events).toContainEqual(["approved", "gate"]);
  });

  it("leaves a gate waiting when the choice is not approve", async () => {
    const ctx = setup(GATE);
    await ctx.engine.run(ctx.questId);
    expect(await ctx.engine.signal(ctx.questId, { kind: "decide", choice: "maybe" })).toMatchObject({ ok: false });
    expect(ctx.store.stepState.state(ctx.questId, "gate")).toBe("needs_human");
  });

  it("fails the gate when the human rejects", async () => {
    const ctx = setup(GATE);
    await ctx.engine.run(ctx.questId);
    expect(await ctx.engine.signal(ctx.questId, { kind: "decide", choice: "reject", note: "nope" })).toEqual({ ok: true, rerun: false });
    expect(ctx.store.stepState.state(ctx.questId, "gate")).toBe("failed");
    expect(ctx.store.quests.must(ctx.questId).needs_human_reason).toContain("nope");
  });

  it("does not handle feedback at a gate without a changes rule", async () => {
    const ctx = setup("steps:\n  - id: gate\n    uses: approval\n    with:\n      message: ok?\n");
    await ctx.engine.run(ctx.questId);
    expect(await ctx.engine.signal(ctx.questId, { kind: "message", text: "x" })).toMatchObject({ ok: false });
  });
});

describe("pipeline limits", () => {
  const LOOPING = [
    "limits:",
    "  maxLoops: 6",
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
    "      shell: check",
    "    on:",
    "      fail:",
    "        goto: build",
    "        prompt: fix {{detail}}",
    "        maxLoops: 5",
  ].join("\n");

  it("raises the fix loop cap above the config value for one pipeline", async () => {
    const ctx = setup(LOOPING, { shellResults: [false, false, false, false, true] });
    await ctx.engine.run(ctx.questId);
    expect(ctx.status()).toEqual({ build: "success", check: "success" });
    expect(ctx.store.quests.must(ctx.questId).fix_loops).toBe(4);
    expect(ctx.store.quests.must(ctx.questId).needs_human).toBe(0);
  });

  it("keeps the config cap without a pipeline override", async () => {
    const ctx = setup(LOOPING.replace("limits:\n  maxLoops: 6\n", ""), { shellResults: [false, false, false, false, true] });
    await ctx.engine.run(ctx.questId);
    expect(ctx.store.quests.must(ctx.questId).needs_human_reason).toBe("fix loop limit exceeded");
  });

  it("stops after the per-rule count even when the pipeline cap is higher", async () => {
    const ctx = setup(LOOPING.replace("maxLoops: 5", "maxLoops: 2"), { shellResults: [false, false, false, false, true] });
    await ctx.engine.run(ctx.questId);
    expect(ctx.store.quests.must(ctx.questId).needs_human_reason).toBe("check loop limit exceeded");
    expect(ctx.store.stepState.loopCount(ctx.questId, "check", "fail")).toBe(3);
  });
});

describe("start requests", () => {
  it("keeps only complete entries", () => {
    expect(
      startsOf([
        { pipeline: "p", repo: "r", prompt: "x", facts: { a: 1 }, labels: {}, dedupeKey: "k" },
        { pipeline: "p", repo: "r", prompt: "  " },
        { prompt: "x" },
        "no",
      ]),
    ).toEqual([
      { pipeline: "p", repo: "r", prompt: "x", facts: { a: 1 }, labels: {}, dedupeKey: "k" },
      { prompt: "x", facts: {}, labels: {} },
    ]);
    expect(startsOf(undefined)).toEqual([]);
  });
});

describe("onlyOnLoop steps", () => {
  const FLOW = [
    "steps:",
    "  - id: open",
    "    uses: channel.send",
    "    with:",
    "      message: opened",
    "  - id: fix",
    "    needs:",
    "      - open",
    "    uses: agent",
    "    with:",
    "      prompt: first fix",
    "      agent: worker",
    "    when: input.given == true",
    "  - id: push",
    "    needs:",
    "      - fix",
    "    uses: channel.send",
    "    with:",
    "      message: pushed",
    "    when: input.given == true || steps.fix.state == 'succeeded'",
    "  - id: watch",
    "    needs:",
    "      - push",
    "    uses: script",
    "    with:",
    "      shell: watch",
    "    on:",
    "      fail:",
    "        goto: fix",
    "        prompt: repair {{detail}}",
    "        maxLoops: 3",
  ].join("\n");

  it("skips the loop-only chain on the first pass and runs it after a loop", async () => {
    const ctx = setup(FLOW, { shellResults: [false, true] });
    await ctx.engine.run(ctx.questId);
    expect(ctx.fake.prompts.map((p) => p.prompt)).toEqual(["first fix\n\nrepair tests failed"]);
    expect(ctx.fake.notes.map((n) => n.text)).toEqual(["opened", "pushed"]);
    expect(ctx.status()).toEqual({ open: "success", fix: "success", push: "success", watch: "success" });
    expect(ctx.store.quests.must(ctx.questId).completed).toBe(1);
  });

  it("completes without ever running them when nothing fails", async () => {
    const ctx = setup(FLOW, { shellResults: [true] });
    await ctx.engine.run(ctx.questId);
    expect(ctx.fake.prompts).toEqual([]);
    expect(ctx.fake.notes.map((n) => n.text)).toEqual(["opened"]);
    expect(ctx.store.quests.must(ctx.questId).completed).toBe(1);
  });
});
