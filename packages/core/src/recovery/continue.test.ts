import { describe, expect, it } from "bun:test";
import { planContinue, resumePrompt } from "./continue.js";
import { BUILD, setup } from "./test-support.js";

async function rig(pipelineYaml = BUILD) {
  const t = setup({ pipelineYaml });
  await t.dispatcher.idle();
  const deps = t.pipeline.engineDeps;
  const def = t.pipeline.definition(t.questId);
  const plan = (opts: Parameters<typeof planContinue>[3] = {}) => planContinue(deps, t.questId, def, opts);
  return { t, plan };
}

describe("resumePrompt", () => {
  it("explains a daemon restart and any other cause", () => {
    expect(resumePrompt("daemon restart")).toContain("The daemon restarted mid-step.");
    expect(resumePrompt("lint failed")).toContain("stopped: lint failed.");
    expect(resumePrompt("x")).toContain("do not redo work that is already finished");
  });
});

describe("planContinue", () => {
  it("resets a running writer step and resumes its session with a prompt", async () => {
    const { t, plan } = await rig();
    t.store.quests.patch(t.questId, { session_id: "sess-1" });
    t.seed("build", "running");
    const result = plan();
    expect(t.status()["build"]).toBe("pending");
    expect([...result.force]).toEqual(["build"]);
    expect(result.inputs.get("build")?.prompt).toContain("daemon restarted");
  });

  it("carries the failure detail into the resume prompt", async () => {
    const { t, plan } = await rig();
    t.store.quests.patch(t.questId, { session_id: "sess-1" });
    t.seed("build", "failed", "tests red");
    expect(plan().inputs.get("build")?.prompt).toContain("stopped: tests red.");
  });

  it("does not hand a prompt to a step without a session or a writer bot", async () => {
    const { t, plan } = await rig();
    t.store.quests.patch(t.questId, { session_id: null });
    t.seed("build", "failed", "x");
    t.seed("check", "failed", "y");
    const result = plan();
    expect([...result.force].sort()).toEqual(["build", "check"]);
    expect(result.inputs.size).toBe(0);
  });

  it("only resets halted steps when asked to", async () => {
    const { t, plan } = await rig();
    t.seed("check", "needs_human", "stopped");
    expect(plan().force.size).toBe(0);
    expect(t.status()["check"]).toBe("halted");
    expect([...plan({ halted: true }).force]).toEqual(["check"]);
    expect(t.status()["check"]).toBe("pending");
  });

  it("resets steps named by hand and ignores unknown ones", async () => {
    const { t, plan } = await rig();
    const result = plan({ reset: ["check", "ghost"] });
    expect([...result.force]).toEqual(["check"]);
    expect(t.status()["check"]).toBe("pending");
  });

  it("rewinds to a goto step with the given text", async () => {
    const { t, plan } = await rig();
    const result = plan({ goto: "build", text: "  try harder  " });
    expect(t.status()).toEqual({ build: "pending", check: "pending" });
    expect(result.force.has("build")).toBe(true);
    expect(result.inputs.get("build")).toEqual({ prompt: "  try harder  " });
    expect(plan({ goto: "build", text: "   " }).inputs.has("build")).toBe(false);
  });

  it("treats the paused step as a cause and ends the pause", async () => {
    const { t, plan } = await rig();
    t.store.stepState.setPause(t.questId, { reason: "retry", step: "check", detail: "ECONNRESET", until: 1, at: 1 });
    const result = plan();
    expect([...result.force]).toEqual(["check"]);
    expect(t.store.stepState.pause(t.questId)).toBeUndefined();
    expect(t.store.questEvents.list(t.questId).some((e) => e.kind === "resumed" && e.detail === "retry backoff elapsed")).toBe(true);
  });

  it("does not log a resumed event when a queued step wakes", async () => {
    const { t, plan } = await rig();
    t.store.stepState.setPause(t.questId, {
      reason: "retry",
      step: "check",
      detail: "waiting for semaphore",
      until: 1,
      at: 1,
      queued: true,
    });
    expect([...plan().force]).toEqual(["check"]);
    expect(t.store.stepState.pause(t.questId)).toBeUndefined();
    expect(t.store.questEvents.list(t.questId).some((e) => e.kind === "resumed")).toBe(false);
  });

  it("describes how each pause ended", async () => {
    for (const [reason, text] of [
      ["quota", "quota pause ended"],
      ["manual", "resumed by hand"],
    ] as const) {
      const { t, plan } = await rig();
      t.store.stepState.setPause(t.questId, { reason, step: "", detail: "", until: null, at: 1 });
      plan();
      expect(t.store.questEvents.list(t.questId).some((e) => e.kind === "resumed" && e.detail === text)).toBe(true);
    }
  });
});
