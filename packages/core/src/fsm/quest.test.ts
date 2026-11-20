import { describe, expect, it } from "bun:test";
import { type QuestInputs, type QuestState, allSettled, haltsExecution, isSettled, questState } from "./quest.js";
import type { StepState } from "./types.js";

const inputs = (steps: StepState[], over: Partial<QuestInputs> = {}): QuestInputs => ({
  steps,
  completed: false,
  terminated: false,
  needsHuman: false,
  pause: undefined,
  ...over,
});

describe("questState", () => {
  const cases: [string, QuestInputs, QuestState][] = [
    ["a completed quest", inputs(["running"], { completed: true }), "done"],
    ["a terminated quest", inputs(["running"], { terminated: true }), "stopped"],
    ["every step settled", inputs(["succeeded", "skipped"]), "done"],
    ["a blocked quest", inputs(["failed"], { needsHuman: true }), "blocked"],
    ["a paused quest", inputs(["paused"], { pause: "quota" }), "paused"],
    ["a quest with a running step", inputs(["succeeded", "running"]), "running"],
    ["a quest with a ready step", inputs(["ready"]), "running"],
    ["a quest with only waiting steps left", inputs(["succeeded", "waiting"]), "waiting"],
    ["a quest that has not started", inputs(["pending", "pending"]), "queued"],
    ["a quest with no steps", inputs([]), "queued"],
    ["a quest between steps", inputs(["succeeded", "pending"]), "running"],
    ["a quest with a failed step and nobody asked yet", inputs(["failed", "pending"]), "running"],
  ];

  it.each(cases)("derives %s", (_name, input, expected) => {
    expect(questState(input)).toBe(expected);
  });

  it("lets a blocked quest win over a pause", () => {
    expect(questState(inputs(["running"], { needsHuman: true, pause: "manual" }))).toBe("blocked");
  });
});

describe("settled steps", () => {
  it("counts succeeded and skipped steps as settled", () => {
    expect(isSettled("succeeded")).toBe(true);
    expect(isSettled("skipped")).toBe(true);
    expect(isSettled("failed")).toBe(false);
    expect(allSettled(["succeeded", "skipped"])).toBe(true);
    expect(allSettled(["succeeded", "waiting"])).toBe(false);
    expect(allSettled([])).toBe(false);
  });
});

describe("haltsExecution", () => {
  it("halts for blocked, finished and manually paused quests only", () => {
    expect(haltsExecution(inputs([], { needsHuman: true }))).toBe(true);
    expect(haltsExecution(inputs([], { completed: true }))).toBe(true);
    expect(haltsExecution(inputs([], { terminated: true }))).toBe(true);
    expect(haltsExecution(inputs([], { pause: "manual" }))).toBe(true);
    expect(haltsExecution(inputs([], { pause: "quota" }))).toBe(false);
    expect(haltsExecution(inputs([], { pause: "retry" }))).toBe(false);
    expect(haltsExecution(inputs([]))).toBe(false);
  });
});
