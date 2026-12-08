import { describe, expect, it } from "bun:test";
import type { QuestStep } from "./api";
import { currentStep, inStepMs, limitNote, pauseNote, progressStates, questGraph, stepSummary } from "./progress";

const step = (over: Partial<QuestStep> & { id: string }): QuestStep => ({
  kind: "agent",
  stage: over.id,
  bot: null,
  needs: [],
  on: {},
  status: "pending",
  attempts: 0,
  detail: null,
  outputFile: null, input: null, outputs: null,
  updatedAt: null,
  enteredAt: null,
  loops: { fail: 0, revise: 0, timeout: 0 },
  retries: 0,
  resumes: 0,
  timeoutMin: null,
  maxWaitMin: null,
  sessionIds: [],
  ...over,
});

const fmt = (ms: number) => `${String(Math.round(ms / 1000))}s`;

describe("quest progress", () => {
  it("draws the pipeline graph with needs and loop edges and drops orphans", () => {
    const g = questGraph([
      step({ id: "plan" }),
      step({ id: "build", needs: ["plan"], on: { fail: "plan", timeout: "build" } }),
      step({ id: "gone", kind: null }),
    ]);
    expect(g.nodes.map((n) => n.id)).toEqual(["plan", "build"]);
    expect(g.edges).toEqual([
      { from: "plan", to: "build", kind: "needs" },
      { from: "build", to: "plan", kind: "fail" },
      { from: "build", to: "build", kind: "timeout" },
    ]);
  });

  it("measures time in the step only while it runs or waits", () => {
    expect(inStepMs(step({ id: "a", status: "running", enteredAt: 1000 }), 6000)).toBe(5000);
    expect(inStepMs(step({ id: "a", status: "wait", enteredAt: null, updatedAt: 2000 }), 6000)).toBe(4000);
    expect(inStepMs(step({ id: "a", status: "success", enteredAt: 1000 }), 6000)).toBeNull();
  });

  it("summarises attempts, loops and retries", () => {
    const s = step({ id: "a", status: "running", enteredAt: 0, attempts: 3, loops: { fail: 1, revise: 0, timeout: 1 }, retries: 2 });
    expect(stepSummary(s, 10_000, fmt)).toBe("running · 10s · x3 · loop 2 · retry 2");
  });

  it("explains the limit that applies", () => {
    expect(limitNote(step({ id: "a", status: "running", enteredAt: 0, timeoutMin: 45 }), 60_000, fmt)).toBe(
      "running 60s of 45 min timeout",
    );
    expect(limitNote(step({ id: "a", status: "wait", enteredAt: 0, maxWaitMin: 30 }), 60_000, fmt)).toBe("waiting 60s of at most 30 min");
    expect(limitNote(step({ id: "a", status: "pending" }), 0, fmt)).toBeNull();
  });

  it("picks the step that needs attention first", () => {
    const steps = [step({ id: "a", status: "success" }), step({ id: "b", status: "timeout" }), step({ id: "c", status: "pending" })];
    expect(currentStep(steps)?.id).toBe("b");
    expect(currentStep([step({ id: "a", status: "success" })])).toBeUndefined();
  });

  it("describes pauses and maps statuses to tones", () => {
    expect(pauseNote({ reason: "retry", step: "build", detail: "503", until: 31_000, at: 0 }, 1000, fmt)).toContain("retrying in 30s");
    expect(pauseNote({ reason: "quota", step: "build", detail: "insufficient_quota", until: null, at: 0 }, 0, fmt)).toContain(
      "until you resume it",
    );
    expect(
      progressStates([
        { id: "a", status: "success" },
        { id: "b", status: "timeout" },
        { id: "c", status: "wait" },
      ]),
    ).toEqual(["ok", "bad", "warn"]);
  });
});
