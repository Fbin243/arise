import { describe, expect, it } from "bun:test";
import type { QuestDetail } from "./api";
import { focusedStep, logsNote, stepEvents } from "./step-focus";

type Step = QuestDetail["steps"][number];
type Event = QuestDetail["events"][number];

function step(over: Partial<Step>): Step {
  return {
    id: "build", kind: "agent", stage: "build", bot: "worker", needs: [], on: {}, status: "success", attempts: 1, detail: null,
    outputFile: null, input: null, outputs: null, updatedAt: 5000, enteredAt: 1000, loops: { fail: 0, revise: 0, timeout: 0 }, retries: 0, resumes: 0,
    timeoutMin: null, maxWaitMin: null, sessionIds: [], ...over,
  };
}

function event(id: string, kind: string, detail: string, ts: number): Event {
  return { id, kind, detail, ts };
}

describe("stepEvents", () => {
  const events = [
    event("1", "stage", "build", 900),
    event("2", "agent:worker", "done", 3000),
    event("3", "agent:worker", "later", 9000),
    event("4", "skip", "build: not needed", 100),
    event("5", "retry_step", "other", 200),
    event("6", "workspace.range", JSON.stringify({ stepId: "build", runId: "r" }), 4000),
    event("7", "agent:reviewer", "x", 3000),
  ];

  it("keeps events that name the step or come from its agent during its run", () => {
    expect(stepEvents(step({}), events).map((e) => e.id)).toEqual(["1", "2", "4", "6"]);
  });

  it("keeps agent events after the start while the step is still running", () => {
    expect(stepEvents(step({ status: "running" }), events).map((e) => e.id)).toEqual(["1", "2", "3", "4", "6"]);
  });

  it("matches only by name when the step has no agent", () => {
    expect(stepEvents(step({ bot: null, kind: "script" }), events).map((e) => e.id)).toEqual(["1", "4", "6"]);
  });
});

describe("focusedStep", () => {
  it("returns only known steps", () => {
    const steps = [step({}), step({ id: "ghost", kind: null })];
    expect(focusedStep(steps, "build")?.id).toBe("build");
    expect(focusedStep(steps, "ghost")).toBeNull();
    expect(focusedStep(steps, null)).toBeNull();
  });
});

describe("logsNote", () => {
  it("explains why a step shows no log", () => {
    expect(logsNote(step({ status: "running" }))).toContain("Waiting");
    expect(logsNote(step({ bot: null, kind: "script" }))).toContain("no agent");
    expect(logsNote(step({}))).toContain("no recorded session");
  });
});
