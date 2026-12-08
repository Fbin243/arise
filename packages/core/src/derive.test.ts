import { describe, expect, it } from "bun:test";
import { deriveDisplay, deriveStatus, LANE_ORDER, parseHint } from "./derive.js";
import { stepFactsOf } from "./step-facts.js";

const base = { terminated: false, completed: false, needsHuman: false, activity: "active" as const };

describe("deriveDisplay", () => {
  it("completed wins", () => expect(deriveStatus({ ...base, completed: true, needsHuman: true })).toBe("done"));
  it("needs human over an integration hint", () => {
    const d = deriveDisplay({ ...base, needsHuman: true, hint: { status: "ci_failed", lane: "waiting" } });
    expect(d).toEqual({ status: "needs_input", lane: "needs_you" });
  });
  it("a needs_you hint wins over needs_input", () => {
    const d = deriveDisplay({ ...base, needsHuman: true, hint: { status: "awaiting_plan", lane: "needs_you" } });
    expect(d).toEqual({ status: "awaiting_plan", lane: "needs_you" });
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
  it("shows retrying or paused in the waiting lane unless a human is needed", () => {
    expect(deriveDisplay({ ...base, pause: "retry" })).toEqual({ status: "retrying", lane: "waiting" });
    expect(deriveDisplay({ ...base, pause: "quota" })).toEqual({ status: "paused", lane: "waiting" });
    expect(deriveDisplay({ ...base, pause: "quota", needsHuman: true }).lane).toBe("needs_you");
  });
});

describe("step derived status", () => {
  it("approval wait goes to needs_you", () => {
    expect(deriveDisplay({ ...base, approvalWait: true })).toEqual({ status: "awaiting_approval", lane: "needs_you" });
  });
  it("complete pipeline without merge is done", () => {
    expect(deriveStatus({ ...base, stepsComplete: true })).toBe("done");
  });
  it("terminated beats complete", () => {
    expect(deriveStatus({ ...base, terminated: true, stepsComplete: true })).toBe("terminated");
  });
  it("derives step facts from rows", () => {
    const defs = [
      { id: "a", uses: "approval" },
      { id: "b", uses: "channel.send" },
    ];
    expect(stepFactsOf(defs, [{ step_id: "a", status: "wait" }])).toEqual({ approvalWait: true, stepsComplete: false, waiting: false });
    expect(stepFactsOf(defs, [{ step_id: "b", status: "wait" }])).toEqual({ approvalWait: false, stepsComplete: false, waiting: true });
    expect(
      stepFactsOf(defs, [
        { step_id: "a", status: "success" },
        { step_id: "b", status: "success" },
      ]),
    ).toEqual({
      approvalWait: false,
      stepsComplete: true,
      waiting: false,
    });
    expect(stepFactsOf([], [])).toEqual({ approvalWait: false, stepsComplete: false, waiting: false });
  });
});
