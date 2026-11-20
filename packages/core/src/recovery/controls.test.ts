import { describe, expect, it } from "bun:test";
import { parsePause } from "./policy.js";
import { BUILD, setup } from "./test-support.js";

async function rig() {
  const t = setup({ pipelineYaml: BUILD });
  await t.dispatcher.idle();
  t.reopen();
  return { t, controls: t.dispatcher.controls };
}

describe("QuestControls", () => {
  it("retries a step and finishes the quest again", async () => {
    const { t, controls } = await rig();
    const before = t.fake.prompts.length;
    t.store.steps.set(t.questId, "build", "fail", "red");
    controls.retryStep(t.questId, "build");
    await t.dispatcher.idle();
    expect(t.status()).toEqual({ build: "success", check: "success" });
    expect(t.fake.prompts.length).toBeGreaterThan(before);
    expect(t.kinds()).toContain("retry_step");
  });

  it("rejects unknown steps and finished quests", async () => {
    const { t, controls } = await rig();
    expect(() => controls.retryStep(t.questId, "ghost")).toThrow("unknown step ghost");
    t.store.quests.patch(t.questId, { completed: 1 });
    expect(() => controls.retryStep(t.questId, "build")).toThrow("quest is already finished");
    expect(() => controls.pause(t.questId)).toThrow("quest is already finished");
    expect(() => controls.unpause(t.questId)).toThrow("quest is already finished");
  });

  it("skips a step with a reason or a default note", async () => {
    const { t, controls } = await rig();
    t.store.steps.set(t.questId, "check", "fail", "red");
    controls.skipStep(t.questId, "check", "  not needed  ");
    await t.dispatcher.idle();
    expect(t.store.steps.list(t.questId).find((s) => s.step_id === "check")?.detail).toBe("skipped: not needed");
    t.reopen();
    controls.skipStep(t.questId, "check", " ");
    await t.dispatcher.idle();
    expect(t.store.steps.list(t.questId).find((s) => s.step_id === "check")?.detail).toBe("skipped: skipped by hand");
  });

  it("goes to a step and reruns from there with guidance", async () => {
    const { t, controls } = await rig();
    const before = t.fake.prompts.length;
    controls.gotoStep(t.questId, "build", "use a map");
    await t.dispatcher.idle();
    expect(t.fake.prompts.slice(before).map((p) => p.prompt)).toEqual(["use a map"]);
    expect(t.store.questEvents.list(t.questId).some((e) => e.kind === "goto" && e.detail === "build: use a map")).toBe(true);
  });

  it("refuses to touch a quest that is blocked on a running step", async () => {
    const { t, controls } = await rig();
    t.store.quests.patch(t.questId, { needs_human: 1 });
    expect(() => controls.pause(t.questId)).toThrow("quest is blocked; retry it instead");
  });

  it("edits facts and reports what changed", async () => {
    const { t, controls } = await rig();
    expect(controls.editFacts(t.questId, { a: 1, b: "x" })).toEqual(["+a", "+b"]);
    expect(controls.editFacts(t.questId, { a: 1, b: "y" })).toEqual(["b"]);
    expect(controls.editFacts(t.questId, { a: null, ghost: null })).toEqual(["-a"]);
    expect(controls.editFacts(t.questId, { c: true }, true)).toEqual(["+c", "-b"]);
    expect(t.store.facts.all(t.questId)).toEqual({ c: true });
    expect(t.store.questEvents.list(t.questId).filter((e) => e.kind === "facts_edit")).toHaveLength(4);
    expect(controls.editFacts(t.questId, { c: true })).toEqual([]);
  });

  it("pauses by hand once, then resumes", async () => {
    const { t, controls } = await rig();
    controls.pause(t.questId, "hold on");
    const pause = parsePause(t.store.stepState.pause(t.questId));
    expect(pause).toMatchObject({ reason: "manual", detail: "hold on", until: null });
    const events = t.store.questEvents.list(t.questId).filter((e) => e.kind === "paused");
    controls.pause(t.questId);
    expect(t.store.questEvents.list(t.questId).filter((e) => e.kind === "paused")).toHaveLength(events.length);
    controls.unpause(t.questId);
    await t.dispatcher.idle();
    expect(t.store.stepState.pause(t.questId)).toBeUndefined();
    expect(t.kinds()).toContain("resumed");
  });

  it("cannot unpause a quest that is not paused", async () => {
    const { t, controls } = await rig();
    expect(() => controls.unpause(t.questId)).toThrow("quest is not paused");
  });

  it("reports whether an interrupt reached a running step", async () => {
    const { t, controls } = await rig();
    expect(controls.interrupt(t.questId)).toBe(false);
  });
});
