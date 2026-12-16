import { describe, expect, it } from "bun:test";
import { type QuestFacts, deriveDisplay, deriveStatus, LANE_ORDER, parseHint } from "./derive.js";

const base = { terminated: false, completed: false, needsHuman: false, activity: "active" as const };

describe("deriveDisplay", () => {
  it("completed wins", () => expect(deriveStatus({ ...base, completed: true, needsHuman: true })).toBe("done"));
  it("needs human over an integration hint", () => {
    const d = deriveDisplay({ ...base, needsHuman: true, hint: { status: "ci_failed", lane: "waiting" } });
    expect(d).toEqual({ status: "needs_input", lane: "needs_you" });
  });
  it("a stuck quest stays in needs_you even with a waiting hint", () => {
    const d = deriveDisplay({ ...base, needsHuman: true, hint: { status: "awaiting_plan", lane: "waiting" } });
    expect(d).toEqual({ status: "needs_input", lane: "needs_you" });
  });
  it("an explicit needs_you hint wins over a plain waiting state", () => {
    expect(deriveDisplay({ ...base, waiting: true, hint: { status: "x", lane: "needs_you" } })).toEqual({ status: "x", lane: "needs_you" });
  });
  it("waiting for an answer is a waiting lane, not needs_you", () => {
    expect(deriveDisplay({ ...base, activity: "waiting_input" })).toEqual({ status: "awaiting_answers", lane: "waiting" });
  });
  it("preserves an explicit hint while waiting for input", () => {
    expect(
      deriveDisplay({ ...base, activity: "waiting_input", haltedStep: true, hint: { status: "confirmation", lane: "waiting" } }),
    ).toEqual({ status: "confirmation", lane: "waiting" });
  });
  it("uses the hint status and lane when nothing blocks", () => {
    expect(deriveDisplay({ ...base, hint: { status: "mergeable", lane: "waiting" } })).toEqual({ status: "mergeable", lane: "waiting" });
  });
  it("waiting steps show a waiting lane", () =>
    expect(deriveDisplay({ ...base, waiting: true })).toEqual({ status: "waiting", lane: "waiting" }));
  it("working without hints", () => expect(deriveStatus(base)).toBe("working"));
  it("separates terminated work from successful completion without stale hints or waits", () => {
    expect(
      deriveDisplay({
        ...base,
        terminated: true,
        needsHuman: true,
        approvalWait: true,
        stepsComplete: true,
        pause: "retry",
        hint: { status: "ci_pending", lane: "waiting" },
      }),
    ).toEqual({ status: "terminated", lane: "terminated" });
    expect(deriveDisplay({ ...base, completed: true, terminated: true })).toEqual({ status: "done", lane: "done" });
    expect(deriveDisplay({ ...base, stepsComplete: true })).toEqual({ status: "done", lane: "done" });
    expect(LANE_ORDER).toEqual(["needs_you", "working", "waiting", "done", "terminated"]);
  });
});

describe("parseHint", () => {
  it("accepts a status with a known lane and rejects everything else", () => {
    expect(parseHint({ status: "ci", lane: "waiting" })).toEqual({ status: "ci", lane: "waiting" });
    expect(parseHint({ status: "ci", lane: "elsewhere" })).toBeUndefined();
    expect(parseHint({ status: "mergeable", lane: "ready" })).toBeUndefined();
    expect(parseHint({ status: "x", lane: "cleared" })).toBeUndefined();
    expect(parseHint({ status: "x", lane: "done" })).toEqual({ status: "x", lane: "done" });
    expect(parseHint({ status: "terminated", lane: "terminated" })).toEqual({ status: "terminated", lane: "terminated" });
    expect(parseHint({ lane: "waiting" })).toBeUndefined();
    expect(parseHint("x")).toBeUndefined();
    expect(parseHint(null)).toBeUndefined();
  });
});

describe("pause display", () => {
  it("puts a quota pause in needs_you and retries or manual pauses in waiting", () => {
    expect(deriveDisplay({ ...base, pause: "retry" })).toEqual({ status: "retrying", lane: "waiting" });
    expect(deriveDisplay({ ...base, pause: "manual" })).toEqual({ status: "paused", lane: "waiting" });
    expect(deriveDisplay({ ...base, pause: "quota" })).toEqual({ status: "paused", lane: "needs_you" });
    expect(deriveDisplay({ ...base, pause: "quota", needsHuman: true }).lane).toBe("needs_you");
  });
});

describe("step derived status", () => {
  it("shows a halted step in needs_you while preserving explicit quest states", () => {
    const halted: QuestFacts = { ...base, activity: "idle", haltedStep: true };
    expect(deriveDisplay(halted)).toEqual({ status: "halted", lane: "needs_you" });
    expect(deriveDisplay({ ...halted, hint: { status: "checking", lane: "waiting" } }).status).toBe("halted");
    expect(deriveDisplay({ ...halted, completed: true }).status).toBe("done");
    expect(deriveDisplay({ ...halted, terminated: true }).status).toBe("terminated");
    expect(deriveDisplay({ ...halted, pause: "manual" }).status).toBe("paused");
    expect(deriveDisplay({ ...halted, approvalWait: true }).status).toBe("awaiting_approval");
    expect(deriveDisplay({ ...halted, activity: "waiting_input" })).toEqual({ status: "awaiting_answers", lane: "waiting" });
    expect(deriveDisplay({ ...halted, needsHuman: true }).status).toBe("needs_input");
  });
  it("approval wait goes to waiting", () => {
    expect(deriveDisplay({ ...base, approvalWait: true })).toEqual({ status: "awaiting_approval", lane: "waiting" });
  });
  it("complete pipeline without merge is done", () => {
    expect(deriveStatus({ ...base, stepsComplete: true })).toBe("done");
  });
  it("terminated beats complete", () => {
    expect(deriveStatus({ ...base, terminated: true, stepsComplete: true })).toBe("terminated");
  });
  it("shows a running step in the working lane instead of idle", () => {
    expect(deriveDisplay({ ...base, activity: "idle", runningStep: true })).toEqual({ status: "running", lane: "working" });
    expect(deriveDisplay({ ...base, activity: "idle" })).toEqual({ status: "idle", lane: "working" });
  });
  it("keeps higher-priority statuses when a step is running", () => {
    const running: QuestFacts = { ...base, activity: "idle", runningStep: true };
    expect(deriveDisplay({ ...running, activity: "active" })).toEqual({ status: "working", lane: "working" });
    expect(deriveDisplay({ ...running, waiting: true })).toEqual({ status: "waiting", lane: "waiting" });
    expect(deriveDisplay({ ...running, approvalWait: true })).toEqual({ status: "awaiting_approval", lane: "waiting" });
    expect(deriveDisplay({ ...running, pause: "manual" })).toEqual({ status: "paused", lane: "waiting" });
    expect(deriveDisplay({ ...running, pause: "retry" })).toEqual({ status: "retrying", lane: "waiting" });
    expect(deriveDisplay({ ...running, terminated: true })).toEqual({ status: "terminated", lane: "terminated" });
    expect(deriveDisplay({ ...running, completed: true })).toEqual({ status: "done", lane: "done" });
    expect(deriveDisplay({ ...running, stepsComplete: true })).toEqual({ status: "done", lane: "done" });
    expect(deriveDisplay({ ...running, needsHuman: true })).toEqual({ status: "needs_input", lane: "needs_you" });
    expect(deriveDisplay({ ...running, hint: { status: "checking", lane: "waiting" } })).toEqual({ status: "checking", lane: "waiting" });
  });
});
