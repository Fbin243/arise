import { describe, expect, it } from "bun:test";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import { InvalidTransition, eventLabel, plainCtx } from "./apply.js";
import type { StepEvent } from "./types.js";

function rig() {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const machine = life.machine;
  return { store, life, questId, machine };
}

describe("StepMachine.step", () => {
  it("writes the state, the log row and the legacy projection together", () => {
    const { store, questId, machine } = rig();
    machine.step(questId, "build", { type: "ready" });
    const applied = machine.step(questId, "build", { type: "start" });
    expect(applied).toEqual({ from: "ready", to: "running", deferred: [] });
    expect(machine.state(questId, "build")).toBe("running");
    expect(store.steps.list(questId).map((r) => [r.step_id, r.status])).toEqual([["build", "running"]]);
    expect(store.transitions.list(questId).map((t) => [t.stepId, t.from, t.to, t.event])).toEqual([
      ["build", "pending", "ready", "ready"],
      ["build", "ready", "running", "start"],
    ]);
  });

  it("refuses an event the state does not take and changes nothing", () => {
    const { store, questId, machine } = rig();
    expect(() => machine.step(questId, "build", { type: "start" })).toThrow(InvalidTransition);
    expect(machine.state(questId, "build")).toBe("pending");
    expect(store.transitions.list(questId)).toEqual([]);
    expect(store.steps.list(questId)).toEqual([]);
  });

  it("rolls the whole transition back when an effect fails", () => {
    const { store, life, questId } = rig();
    life.machine.step(questId, "build", { type: "ready" });
    life.machine.step(questId, "build", { type: "start" });
    store.steps.project = () => {
      throw new Error("disk full");
    };
    expect(() => life.machine.step(questId, "build", { type: "outcome", kind: "success", detail: "ok" })).toThrow("disk full");
    expect(life.machine.state(questId, "build")).toBe("running");
    expect(store.transitions.list(questId)).toHaveLength(2);
  });

  it("runs timeline and counter effects and hands the async ones back", () => {
    const { store, questId, machine } = rig();
    machine.step(questId, "build", { type: "ready" });
    machine.step(questId, "build", { type: "start" });
    const ctx = { ...plainCtx("build"), emit: "built", rules: { fail: false, revise: false, timeout: true } };
    const applied = machine.step(questId, "build", { type: "timeout", detail: "slow" }, ctx);
    expect(applied.to).toBe("failed");
    expect(applied.deferred.map((e) => e.type)).toEqual(["dropPoll", "route"]);
    expect(store.questEvents.list(questId).map((e) => e.kind)).toContain("timeout");
    expect(store.steps.list(questId)[0]).toMatchObject({ status: "timeout", detail: "slow" });
  });

  it("keeps retry bookkeeping in step_state and the pause at quest scope", () => {
    const { store, questId, machine } = rig();
    machine.step(questId, "build", { type: "ready" });
    machine.step(questId, "build", { type: "start" });
    const ctx = { ...plainCtx("build", 5000), retry: { attempts: 0, max: 3, delayMs: 1000 } };
    machine.step(questId, "build", { type: "failure", error: { kind: "transient", message: "ECONNRESET" } }, ctx);
    expect(machine.state(questId, "build")).toBe("retry_wait");
    expect(store.stepState.counter(questId, "build", "retry")).toBe(1);
    expect(store.stepState.pause(questId)).toMatchObject({ reason: "retry", step: "build", until: 6000 });
    expect(store.jobs.byDedupe(`quest.timer:${questId}:build`)?.runAt).toBe(6000);
    machine.step(questId, "build", { type: "timer" });
    expect(machine.state(questId, "build")).toBe("ready");
  });

  it("pauses the quest clock on a quota pause", () => {
    const { store, questId, machine } = rig();
    machine.step(questId, "build", { type: "ready" });
    machine.step(questId, "build", { type: "start" });
    const ctx = { ...plainCtx("build"), quota: { count: 0, max: 2, cooldownMin: 1 } };
    machine.step(questId, "build", { type: "failure", error: { kind: "quota", message: "no credit" } }, ctx);
    expect(store.quests.must(questId).wait_since).not.toBeNull();
    expect(machine.state(questId, "build")).toBe("paused");
  });

  it("flags a rerun and clears it again", () => {
    const { store, questId, machine } = rig();
    machine.step(questId, "plan", { type: "ready" });
    machine.step(questId, "plan", { type: "start" });
    machine.step(questId, "plan", { type: "outcome", kind: "halt", detail: "awaiting" });
    machine.step(questId, "plan", { type: "decided", verdict: "rerun", detail: "" });
    expect(store.stepState.rerun(questId)).toBe(true);
    machine.setRerun(questId, false);
    expect(store.stepState.rerun(questId)).toBe(false);
  });
});

describe("StepMachine quest controls", () => {
  it("restarts every step from pending and drops the pause and counters", () => {
    const { store, questId, machine } = rig();
    machine.step(questId, "a", { type: "ready" });
    machine.step(questId, "a", { type: "start" });
    machine.step(questId, "a", { type: "outcome", kind: "success", detail: "ok" });
    machine.setPause(questId, { reason: "quota", step: "a", detail: "x", until: null, at: 1 });
    store.stepState.setCounter(questId, "a", "quota", 2);
    machine.restart(questId, ["a", "b"]);
    expect([...machine.states(questId)]).toEqual([
      ["a", "pending"],
      ["b", "pending"],
    ]);
    expect(store.stepState.pause(questId)).toBeUndefined();
    expect(store.stepState.counter(questId, "a", "quota")).toBe(0);
    expect(store.transitions.list(questId).at(-1)?.event).toBe("reset:restart");
  });

  it("sets and clears the quest pause and counts loops", () => {
    const { store, questId, machine } = rig();
    machine.setPause(questId, { reason: "manual", step: "", detail: "hold", until: null, at: 1 });
    expect(store.stepState.pause(questId)).toMatchObject({ reason: "manual" });
    machine.clearPause(questId);
    expect(store.stepState.pause(questId)).toBeUndefined();
    expect(machine.bumpLoop(questId, "check", "fail")).toBe(1);
    expect(machine.bumpLoop(questId, "check", "fail")).toBe(2);
  });

  it("cancels running steps when the quest is terminated", () => {
    const { store, life, questId, machine } = rig();
    machine.step(questId, "a", { type: "ready" });
    machine.step(questId, "a", { type: "start" });
    life.terminate(questId, "stopped by human");
    expect(machine.state(questId, "a")).toBe("cancelled");
    expect(store.steps.list(questId)[0]).toMatchObject({ status: "halted", detail: "stopped by human" });
  });
});

describe("eventLabel", () => {
  it("names the event and its variant", () => {
    const cases: [StepEvent, string][] = [
      [{ type: "start" }, "start"],
      [{ type: "outcome", kind: "wait", detail: "" }, "outcome:wait"],
      [{ type: "failure", error: { kind: "quota", message: "" } }, "failure:quota"],
      [{ type: "decided", verdict: "rerun", detail: "" }, "decided:rerun"],
      [{ type: "reset", cause: "goto" }, "reset:goto"],
    ];
    for (const [event, label] of cases) expect(eventLabel(event)).toBe(label);
  });
});
