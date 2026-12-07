import { describe, expect, it } from "bun:test";
import { formatDuration, groupByLane, isNaming, LANES, stageIndex, timeAgo, toneOf } from "./lanes";
import type { Quest } from "./api";

const q = (over: Partial<Quest>): Quest => ({
  id: "i",
  repoId: "r",
  title: "t",
  branch: null,
  slug: null,
  stage: "queued",
  activity: "idle",
  status: "idle",
  lane: "working",
  needsHumanReason: null,
  worktree: null,
  pause: null,
  progress: [],
  labels: {},
  facts: {},
  plan: null,
  fixLoops: 0,
  costUsd: 0,
  createdAt: 0,
  startedAt: null,
  updatedAt: 0,
  ...over,
});

describe("lanes", () => {
  it("groups and sorts newest first", () => {
    const g = groupByLane([q({ id: "a", updatedAt: 1 }), q({ id: "b", updatedAt: 5 }), q({ id: "c", lane: "done" })]);
    expect(g.working.map((x) => x.id)).toEqual(["b", "a"]);
    expect(g.done).toHaveLength(1);
  });
  it("keeps stopped history separate from successful quests and sorts it newest first", () => {
    const grouped = groupByLane([
      q({ id: "stopped-old", lane: "terminated", status: "terminated", updatedAt: 1 }),
      q({ id: "finished", lane: "done", status: "done", updatedAt: 2 }),
      q({ id: "stopped-new", lane: "terminated", status: "terminated", updatedAt: 3 }),
    ]);
    expect(grouped.terminated.map((quest) => quest.id)).toEqual(["stopped-new", "stopped-old"]);
    expect(grouped.done.map((quest) => quest.id)).toEqual(["finished"]);
    expect(LANES.at(-1)).toEqual({ id: "terminated", title: "Terminated" });
    expect(groupByLane([]).terminated).toEqual([]);
  });
  it("formats durations", () => {
    expect(formatDuration(5000)).toBe("5s");
    expect(formatDuration(125000)).toBe("2m 5s");
    expect(formatDuration(3_900_000)).toBe("1h 5m");
  });
  it("detects naming", () => {
    expect(isNaming(q({}))).toBe(true);
    expect(isNaming(q({ slug: "x" }))).toBe(false);
  });
});

describe("presentation helpers", () => {
  it("maps stages, tones and relative time", () => {
    expect(stageIndex("verifying")).toBe(2);
    expect(stageIndex("queued")).toBe(-1);
    expect(toneOf("verify_fail")).toBe("bad");
    expect(toneOf("quest_done")).toBe("ok");
    expect(toneOf("quest.completed")).toBe("ok");
    expect(toneOf("quest.blocked")).toBe("bad");
    expect(toneOf("agent:implementer")).toBe("agent");
    expect(toneOf("stage")).toBe("plain");
    expect(timeAgo(0, 30_000)).toBe("just now");
    expect(timeAgo(0, 5 * 60_000)).toBe("5m ago");
    expect(timeAgo(0, 3 * 3_600_000)).toBe("3h ago");
  });
});
