import { describe, expect, it } from "bun:test";
import { BUILD, hang, setup } from "./recovery/test-support.js";

const GATED = [
  "steps:",
  "  - { id: draft, kind: agent, bot: worker, prompt: draft }",
  "  - { id: gate, kind: approval, needs: [draft], with: { text: 'ok?' } }",
  "  - { id: ship, kind: notify, needs: [gate], with: { text: shipped } }",
].join("\n");

const RESUMABLE = [
  "steps:",
  "  - { id: plan, kind: notify, with: { text: planned } }",
  "  - { id: build, kind: agent, bot: worker, needs: [plan], prompt: build, resume: true }",
  "  - { id: check, kind: shell, needs: [build], with: { run: check } }",
].join("\n");

describe("Pipeline run", () => {
  it("creates the workspace once, walks the steps in order and completes the quest", async () => {
    const t = setup({ pipelineYaml: BUILD });
    await t.dispatcher.idle();
    expect(t.status()).toEqual({ build: "success", check: "success" });
    expect(t.store.quests.must(t.questId).completed).toBe(1);
    expect(t.fake.calls.filter((c) => c === "ws:create")).toHaveLength(1);
    expect(t.fake.calls.indexOf("agent:worker")).toBeGreaterThan(t.fake.calls.indexOf("ws:create"));
  });

  it("blocks the quest when the run itself throws", async () => {
    const t = setup({ pipelineYaml: BUILD, opts: { throwOnAgent: "worker" } });
    await t.dispatcher.idle();
    const q = t.store.quests.must(t.questId);
    expect(q.needs_human).toBe(1);
    expect(q.needs_human_reason).toContain("worker crashed");
    expect(q.completed).toBe(0);
  });

  it("reports unknown pipelines", async () => {
    const t = setup({ pipelineYaml: BUILD });
    await t.dispatcher.idle();
    t.store.quests.patch(t.questId, { pipeline: "ghost" });
    expect(() => t.pipeline.definition(t.questId)).toThrow("unknown pipeline ghost");
  });

  it("exposes the loaded registries and swaps them on reload", async () => {
    const t = setup({ pipelineYaml: BUILD });
    expect([...t.pipeline.registries.pipelines.keys()]).toContain("p");
    const next = { ...t.pipeline.registries, pipelines: new Map() };
    t.pipeline.reload(t.pipeline.engineDeps.config, next);
    expect(t.pipeline.registries.pipelines.size).toBe(0);
  });

  it("skips onlyOnLoop steps that nothing asked to redo", async () => {
    const t = setup({
      pipelineYaml:
        "steps:\n  - { id: fix, kind: notify, with: { onlyOnLoop: true, text: x } }\n  - { id: done, kind: notify, needs: [fix], with: { text: y } }\n",
    });
    await t.dispatcher.idle();
    expect(t.store.steps.list(t.questId).find((s) => s.step_id === "fix")?.detail).toBe("skipped: nothing to redo");
    expect(t.store.quests.must(t.questId).completed).toBe(1);
  });
});

describe("Pipeline interrupts", () => {
  it("counts guarded runs and force-stops them", async () => {
    const t = setup({ pipelineYaml: BUILD });
    const aborted = hang(t.runtime, 1);
    await new Promise((r) => setTimeout(r, 30));
    expect(t.pipeline.guarded(t.questId)).toBe(true);
    expect(t.pipeline.interrupt(t.questId, "stop now")).toBe(1);
    await t.dispatcher.idle();
    expect(aborted).toEqual(["sess-1"]);
    expect(t.pipeline.guarded(t.questId)).toBe(false);
    expect(t.pipeline.interrupt(t.questId, "again")).toBe(0);
  });
});

describe("Pipeline signals", () => {
  it("approves a waiting gate and finishes the quest", async () => {
    const t = setup({ pipelineYaml: GATED });
    await t.dispatcher.idle();
    expect(t.status().gate).toBe("wait");
    expect(await t.pipeline.signal(t.questId, { kind: "approve" })).toEqual({ ok: true, rerun: false });
    expect(t.status()).toEqual({ draft: "success", gate: "success", ship: "success" });
    expect(t.kinds()).toContain("approved");
    expect(t.store.quests.must(t.questId).completed).toBe(1);
  });

  it("reports that nothing is waiting for a signal", async () => {
    const t = setup({ pipelineYaml: BUILD });
    await t.dispatcher.idle();
    expect(await t.pipeline.signal(t.questId, { kind: "approve" })).toEqual({
      ok: false,
      error: "nothing is waiting for that",
      rerun: false,
    });
  });

  it("does not count approval gates as waiting steps", async () => {
    const t = setup({ pipelineYaml: GATED });
    await t.dispatcher.idle();
    expect(t.pipeline.hasWaiting(t.questId)).toBe(false);
  });
});

describe("Pipeline guidance", () => {
  it("restarts from the resume step with the user's guidance", async () => {
    const t = setup({ pipelineYaml: RESUMABLE });
    await t.dispatcher.idle();
    const before = t.fake.prompts.length;
    t.store.quests.patch(t.questId, { completed: 0, needs_human: 1 });
    t.dispatcher.resume(t.questId, "use the cache");
    await t.dispatcher.idle();
    expect(t.fake.prompts.slice(before).map((p) => p.prompt)).toEqual(["User guidance: use the cache"]);
    expect(t.kinds()).toContain("user_guidance");
    expect(t.status()).toEqual({ plan: "success", build: "success", check: "success" });
  });

  it("blocks when the pipeline has no resume step", async () => {
    const t = setup({ pipelineYaml: BUILD });
    await t.dispatcher.idle();
    t.store.quests.patch(t.questId, { completed: 0, needs_human: 1 });
    t.dispatcher.resume(t.questId, "hello");
    await t.dispatcher.idle();
    expect(t.store.quests.must(t.questId).needs_human_reason).toContain("has no resume step");
  });
});

describe("Pipeline advance", () => {
  it("ignores quests that are finished or paused", async () => {
    const t = setup({ pipelineYaml: BUILD });
    await t.dispatcher.idle();
    await t.pipeline.advance(t.questId);
    await t.pipeline.advance("missing");
    expect(t.status()).toEqual({ build: "success", check: "success" });
  });

  it("times out a waiting step that waited past maxWaitMin", async () => {
    const t = setup({
      pipelineYaml: "steps:\n  - { id: hold, kind: script, run: x.sh, maxWaitMin: 0.0001 }\n",
    });
    await t.dispatcher.idle();
    t.reopen();
    t.store.steps.set(t.questId, "hold", "wait");
    await new Promise((r) => setTimeout(r, 20));
    await t.pipeline.advance(t.questId);
    expect(t.status().hold).toBe("timeout");
    expect(t.store.quests.must(t.questId).needs_human_reason).toContain("hold timed out");
  });
});
