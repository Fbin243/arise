import { describe, expect, it } from "bun:test";
import type { TimelineTransition } from "./api";
import { placement, timelineView, toneOf } from "./timeline";

const t = (id: number, stepId: string, to: TimelineTransition["to"], at: number): TimelineTransition => ({
  id,
  stepId,
  from: "pending",
  to,
  event: "start",
  at,
  sinceStart: 0,
});

describe("timeline view", () => {
  it("builds one lane per step with segments ending where the next state begins", () => {
    const view = timelineView(
      [
        t(1, "a", "running", 1000),
        t(2, "b", "running", 1500),
        t(3, "a", "waiting", 2000),
        t(4, "a", "succeeded", 3000),
        t(5, "b", "failed", 4000),
      ],
      false,
      9999,
    );
    expect(view.start).toBe(1000);
    expect(view.end).toBe(4000);
    expect(view.lanes.map((l) => l.stepId)).toEqual(["a", "b"]);
    expect(view.lanes[0]?.segments).toEqual([
      { state: "running", start: 1000, end: 2000 },
      { state: "waiting", start: 2000, end: 3000 },
      { state: "succeeded", start: 3000, end: 3000 },
    ]);
    expect(view.lanes[1]?.segments[1]).toEqual({ state: "failed", start: 4000, end: 4000 });
  });

  it("extends a still-running step to now while the quest is live", () => {
    const rows = [t(1, "a", "running", 1000)];
    expect(timelineView(rows, true, 5000).lanes[0]?.segments[0]).toEqual({ state: "running", start: 1000, end: 5000 });
    expect(timelineView(rows, false, 5000).lanes[0]?.segments[0]).toEqual({ state: "running", start: 1000, end: 1000 });
  });

  it("is empty without transitions and places segments as percentages", () => {
    expect(timelineView([], true, 7)).toEqual({ start: 7, end: 7, lanes: [] });
    const view = { start: 0, end: 200, lanes: [] };
    expect(placement({ state: "running", start: 50, end: 150 }, view)).toEqual({ left: 25, width: 50 });
    expect(placement({ state: "running", start: 0, end: 0 }, { start: 0, end: 0, lanes: [] })).toEqual({ left: 0, width: 0 });
  });

  it("groups states into tones", () => {
    expect(toneOf("succeeded")).toBe("ok");
    expect(toneOf("needs_human")).toBe("bad");
    expect(toneOf("running")).toBe("active");
    expect(toneOf("retry_wait")).toBe("wait");
    expect(toneOf("pending")).toBe("idle");
  });
});
