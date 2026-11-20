import { describe, expect, it } from "bun:test";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { BOTS, tree } from "../test-support.js";
import { BUILD, setup } from "./test-support.js";

describe("resume from checkpoint", () => {
  it("resumes the interrupted step and keeps earlier successes", async () => {
    const yaml =
      "steps:\n  - { id: plan, kind: notify, with: { text: hi } }\n  - { id: build, kind: agent, bot: worker, needs: [plan], prompt: build }\n  - { id: check, kind: shell, needs: [build], with: { run: check } }\n";
    const t = setup({ pipelineYaml: yaml });
    await t.dispatcher.idle();
    t.reopen();
    t.store.quests.patch(t.questId, { session_id: "sess-1" });
    t.store.steps.set(t.questId, "build", "running");
    t.store.steps.set(t.questId, "check", "pending");
    const before = t.fake.prompts.length;
    const restarted = t.restart();
    await restarted.recover();
    await restarted.idle();
    expect(t.status()).toEqual({ plan: "success", build: "success", check: "success" });
    expect(t.fake.prompts.slice(before).map((p) => p.prompt)).toEqual([expect.stringContaining("daemon restarted mid-step")]);
    expect(t.store.quests.must(t.questId).completed).toBe(1);
    expect(t.kinds()).toContain("resume");
    expect(t.fake.notes.filter((n) => n.text === "hi")).toHaveLength(1);
  });

  it("re-runs a script step without a resume prompt", async () => {
    let calls = 0;
    const t = setup({ pipelineYaml: "steps:\n  - { id: job, kind: script, run: idem.sh }\n" });
    t.fake.ports.script.run = async () => {
      calls += 1;
      return { exitCode: 0, stdout: "ok", stderr: "", timedOut: false, truncated: false };
    };
    await t.dispatcher.idle();
    t.reopen();
    t.store.steps.set(t.questId, "job", "running");
    const restarted = t.restart();
    await restarted.recover();
    await restarted.idle();
    expect(calls).toBe(2);
    expect(t.status().job).toBe("success");
  });

  it("caps automatic resumes per step", async () => {
    const t = setup({ pipelineYaml: BUILD, config: "recovery:\n  maxAutoResume: 2\n" });
    await t.dispatcher.idle();
    for (let i = 0; i < 3; i++) {
      t.reopen();
      t.store.steps.set(t.questId, "build", "running");
      t.store.steps.set(t.questId, "check", "pending");
      const restarted = t.restart();
      await restarted.recover();
      await restarted.idle();
      if (i < 2) t.store.stepState.setCounter(t.questId, "build", "resume", i + 1);
    }
    expect(t.store.quests.must(t.questId).needs_human_reason).toContain("interrupted by daemon restart");
  });

  it("resumes a quest interrupted between steps", async () => {
    const t = setup({ pipelineYaml: BUILD });
    await t.dispatcher.idle();
    t.reopen();
    t.store.steps.set(t.questId, "check", "pending");
    const restarted = t.restart();
    await restarted.recover();
    await restarted.idle();
    expect(t.store.quests.must(t.questId).completed).toBe(1);
  });

  it("retry resumes from the failed step; fromStart restarts everything", async () => {
    const t = setup({ pipelineYaml: BUILD, opts: { shellResults: [false, true, true] } });
    await t.dispatcher.idle();
    expect(t.status()).toEqual({ build: "success", check: "fail" });
    expect(t.fake.prompts).toHaveLength(1);
    t.dispatcher.reArise(t.questId);
    await t.dispatcher.idle();
    expect(t.fake.prompts).toHaveLength(1);
    expect(t.status()).toEqual({ build: "success", check: "success" });
    t.reopen();
    t.dispatcher.reArise(t.questId, { fromStart: true });
    await t.dispatcher.idle();
    expect(t.fake.prompts).toHaveLength(2);
  });
});

describe("manual controls", () => {
  const BLOCKED =
    "steps:\n  - { id: a, kind: notify, with: { text: one } }\n  - { id: b, kind: shell, needs: [a], with: { run: b } }\n  - { id: c, kind: notify, needs: [b], with: { text: three } }\n";

  it("skips a step with a reason and records the event", async () => {
    const t = setup({ pipelineYaml: BLOCKED, opts: { shellResults: [false] } });
    await t.dispatcher.idle();
    expect(t.status().b).toBe("fail");
    t.dispatcher.controls.skipStep(t.questId, "b", "checked by hand");
    await t.dispatcher.idle();
    expect(t.status()).toEqual({ a: "success", b: "success", c: "success" });
    expect(t.store.steps.list(t.questId).find((s) => s.step_id === "b")?.detail).toBe("skipped: checked by hand");
    expect(t.store.questEvents.list(t.questId).find((e) => e.kind === "skip")?.detail).toBe("b: checked by hand");
  });

  it("retries one step", async () => {
    const t = setup({ pipelineYaml: BLOCKED, opts: { shellResults: [false, true] } });
    await t.dispatcher.idle();
    t.dispatcher.controls.retryStep(t.questId, "b");
    await t.dispatcher.idle();
    expect(t.status().c).toBe("success");
    expect(t.kinds()).toContain("retry_step");
  });

  it("goes to a step and resets it with its dependents", async () => {
    const t = setup({ pipelineYaml: BLOCKED });
    await t.dispatcher.idle();
    t.reopen();
    t.dispatcher.controls.gotoStep(t.questId, "b");
    await t.dispatcher.idle();
    expect(t.fake.notes.filter((n) => n.text === "one")).toHaveLength(1);
    expect(t.fake.notes.filter((n) => n.text === "three")).toHaveLength(2);
    expect(t.kinds()).toContain("goto");
  });

  it("rejects unknown steps and finished quests", async () => {
    const t = setup({ pipelineYaml: BLOCKED });
    await t.dispatcher.idle();
    expect(() => t.dispatcher.controls.retryStep(t.questId, "b")).toThrow("already finished");
    t.reopen();
    expect(() => t.dispatcher.controls.retryStep(t.questId, "zzz")).toThrow("unknown step zzz");
  });

  it("edits facts with merge, delete and replace", async () => {
    const t = setup({ pipelineYaml: BLOCKED });
    await t.dispatcher.idle();
    t.store.facts.set(t.questId, "keep", 1);
    t.store.facts.set(t.questId, "drop", 2);
    expect(t.dispatcher.controls.editFacts(t.questId, { keep: 5, fresh: { a: 1 }, drop: null })).toEqual(["keep", "+fresh", "-drop"]);
    expect(t.store.facts.get(t.questId, "keep")).toBe(5);
    expect(t.store.facts.get(t.questId, "drop")).toBeUndefined();
    t.dispatcher.controls.editFacts(t.questId, { only: true }, true);
    expect(Object.keys(t.store.facts.all(t.questId))).toEqual(["only"]);
    expect(t.kinds().filter((k) => k === "facts_edit")).toHaveLength(2);
  });
});

describe("wait deadline", () => {
  it("blocks a wait that outlives maxWaitMin", async () => {
    const yaml =
      "steps:\n  - id: w\n    kind: wait\n    maxWaitMin: 0.0005\n    until: { event: custom.never }\n  - { id: after, kind: notify, needs: [w], with: { text: ok } }\n";
    const t = setup({ pipelineYaml: yaml });
    await t.dispatcher.idle();
    expect(t.status().w).toBe("wait");
    await new Promise((r) => setTimeout(r, 60));
    await t.dispatcher.advance(t.questId);
    expect(t.status().w).toBe("timeout");
    expect(t.store.quests.must(t.questId).needs_human_reason).toContain("w timed out: waited longer than 0.0005 min");
  });

  it("routes a wait timeout through on.timeout", async () => {
    const yaml =
      "steps:\n  - id: w\n    kind: wait\n    maxWaitMin: 0.0005\n    until: { event: custom.never }\n    on: { timeout: { goto: tell, maxLoops: 1 } }\n  - { id: tell, kind: notify, with: { text: 'still waiting' } }\n";
    const t = setup({ pipelineYaml: yaml });
    await t.dispatcher.idle();
    await new Promise((r) => setTimeout(r, 60));
    await t.dispatcher.advance(t.questId);
    expect(t.fake.notes.some((n) => n.text === "still waiting")).toBe(true);
  });
});

describe("pipeline validation of recovery fields", () => {
  it("rejects maxWaitMin and remindMin on the wrong kinds", () => {
    const home = tree({
      ...BOTS,
      "pipelines/p.yaml":
        "steps:\n  - { id: a, kind: approval, maxWaitMin: 5 }\n  - { id: b, kind: notify, remindMin: 5, with: { text: x } }\n  - { id: c, kind: shell, maxWaitMin: 5, with: { run: x } }\n  - { id: d, kind: script, run: x.sh, maxWaitMin: 5, retry: { max: 2 }, timeoutMin: 3, idleMin: 1 }\n",
    });
    expect(() => loadRegistries(standardLayers(home, null))).toThrow(/maxWaitMin|remindMin/);
  });
});
