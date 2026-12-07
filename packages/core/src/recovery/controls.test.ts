import { describe, expect, it, spyOn } from "bun:test";
import { StepOpenError } from "./controls.js";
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
    t.seed("build", "failed", "red");
    controls.retryStep(t.questId, "build");
    await t.dispatcher.idle();
    expect(t.status()).toEqual({ build: "success", check: "success" });
    expect(t.fake.prompts.length).toBeGreaterThan(before);
    expect(t.kinds()).toContain("retry_step");
  });

  it("rejects unknown steps and finished quests", async () => {
    const { t, controls } = await rig();
    const retryUnknown = () => controls.retryStep(t.questId, "ghost");
    expect(retryUnknown).toThrow(StepOpenError);
    expect(retryUnknown).toThrow(expect.objectContaining({ kind: "unknown_step", message: "unknown step ghost" }));
    t.store.quests.patch(t.questId, { completed: 1 });
    expect(retryUnknown).toThrow(expect.objectContaining({ kind: "state_conflict", message: "quest is already finished" }));
    expect(() => controls.pause(t.questId)).toThrow("quest is already finished");
    expect(() => controls.unpause(t.questId)).toThrow("quest is already finished");
  });

  it("checks for a pending conversation before checking whether the quest is finished", async () => {
    const { t, controls } = await rig();
    t.store.quests.patch(t.questId, { completed: 1 });
    t.store.stepState.setMark(t.questId, "@quest", "chat.pending", 1);
    expect(() => controls.retryStep(t.questId, "build")).toThrow(
      expect.objectContaining({ kind: "state_conflict", message: "agent conversation is pending; wait before reopening steps" }),
    );
  });

  it("skips a step with a reason or a default note", async () => {
    const { t, controls } = await rig();
    t.seed("check", "failed", "red");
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

  it.each([
    ["build", ["use a map"]],
    ["check", ["build"]],
  ] as const)("goes to %s while a step is running and drops the interrupted result", async (target, prompts) => {
    const t = setup({ pipelineYaml: BUILD });
    const entered = new Promise<void>((resolve) => {
      const base = t.runtime.runAgent.bind(t.runtime);
      let first = true;
      t.runtime.runAgent = (a) => {
        if (!first) return base(a);
        first = false;
        a.onSession?.("sess-1");
        resolve();
        return new Promise((done) => {
          t.runtime.abort = async () => {
            done({ sessionId: "sess-1", text: "late", costUsd: 0, tokens: 0, needsInput: false });
          };
        });
      };
    });
    await entered;
    expect(t.dispatcher.busy(t.questId)).toBe(true);
    t.dispatcher.controls.gotoStep(t.questId, target, "use a map");
    await t.dispatcher.idle();
    expect(t.fake.prompts.map((p) => p.prompt)).toEqual([...prompts]);
    expect(t.status()).toEqual({ build: "success", check: "success" });
    expect(t.store.questEvents.list(t.questId).some((e) => (e.detail ?? "").includes("jumped to step"))).toBe(false);
    expect(t.store.questEvents.list(t.questId).some((e) => e.kind === "goto" && e.detail === `${target}: use a map`)).toBe(true);
  });

  it("still refuses retry and skip while a step is running", async () => {
    const t = setup({ pipelineYaml: BUILD });
    expect(t.dispatcher.busy(t.questId)).toBe(true);
    expect(() => t.dispatcher.controls.retryStep(t.questId, "ghost")).toThrow(
      expect.objectContaining({ kind: "state_conflict", message: "quest is running a step; interrupt it first" }),
    );
    expect(() => t.dispatcher.controls.skipStep(t.questId, "build", "")).toThrow("interrupt it first");
    await t.dispatcher.idle();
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
    expect(controls.editFacts(t.questId, { c: true })).toEqual([]);
    expect(controls.editFacts(t.questId, { c: true }, true)).toEqual([]);
    expect(
      t.store.questEvents
        .list(t.questId)
        .filter((e) => e.kind === "facts_edit")
        .map((e) => e.detail),
    ).toEqual(["+a, +b", "b", "-a", "+c, -b"]);
  });

  it("rejects reserved keys with null even when nothing would change", async () => {
    const { t, controls } = await rig();
    const before = t.store.facts.all(t.questId);
    const events = t.kinds();
    expect(() => controls.editFacts(t.questId, { pause: null })).toThrow('fact "pause" is reserved');
    expect(() => controls.editFacts(t.questId, { fresh: 1, "retry.build": null }, true)).toThrow('fact "retry.build" is reserved');
    expect(t.store.facts.all(t.questId)).toEqual(before);
    expect(t.kinds()).toEqual(events);
  });

  it.each([
    ["merge", false],
    ["replace", true],
  ] as const)("rolls back facts %s when audit insertion fails", async (_mode, replace) => {
    const { t, controls } = await rig();
    t.store.facts.set(t.questId, "existing", 1);
    t.store.facts.set(t.questId, "drop", true);
    t.store.facts.set(t.questId, "omitted", 2);
    const before = t.store.facts.all(t.questId);
    const events = t.kinds();
    const add = spyOn(t.store.questEvents, "add").mockImplementation(() => {
      throw new Error("audit insert failed");
    });
    try {
      expect(() => controls.editFacts(t.questId, { existing: 3, fresh: 4, drop: null }, replace)).toThrow("audit insert failed");
      expect(add).toHaveBeenCalledWith(t.questId, "facts_edit", replace ? "existing, +fresh, drop, -omitted" : "existing, +fresh, -drop");
      expect(t.store.facts.all(t.questId)).toEqual(before);
      expect(t.kinds()).toEqual(events);
    } finally {
      add.mockRestore();
    }
  });

  it("retains an unchanged null when replacing facts without recording an edit", async () => {
    const { t, controls } = await rig();
    t.store.facts.set(t.questId, "qa.null", null);

    expect(controls.editFacts(t.questId, { "qa.null": null }, true)).toEqual([]);
    expect(t.store.facts.all(t.questId)).toEqual({ "qa.null": null });
    expect(t.kinds()).not.toContain("facts_edit");
  });

  it("stores explicit nulls and deletes omitted keys in a replacement", async () => {
    const { t, controls } = await rig();
    t.store.facts.set(t.questId, "items", 1);
    t.store.facts.set(t.questId, "constructor", "old");

    expect(controls.editFacts(t.questId, { items: null, toString: null }, true)).toEqual(["items", "+toString", "-constructor"]);
    expect(t.store.facts.all(t.questId)).toEqual({ items: null, toString: null });
    expect(t.store.questEvents.list(t.questId).find((e) => e.kind === "facts_edit")?.detail).toBe("items, +toString, -constructor");
  });

  it("deletes a stored null through a merge", async () => {
    const { t, controls } = await rig();
    t.store.facts.set(t.questId, "qa.null", null);
    t.store.facts.set(t.questId, "items", 1);

    expect(controls.editFacts(t.questId, { "qa.null": null })).toEqual(["-qa.null"]);
    expect(t.store.facts.all(t.questId)).toEqual({ items: 1 });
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
