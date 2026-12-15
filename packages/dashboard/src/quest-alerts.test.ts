import { describe, expect, it } from "bun:test";
import { alertOf, newAlerts, STALL_AFTER_MS } from "./quest-alerts";

type Source = Parameters<typeof alertOf>[0];

const now = 100 * STALL_AFTER_MS;

const q = (over: Partial<Source>): Source => ({
  id: "q1",
  title: "Fix login",
  status: "working",
  lane: "working",
  activity: "active",
  needsHumanReason: null,
  updatedAt: now,
  startedAt: 0,
  ...over,
});

describe("quest alerts", () => {
  it("reports quests that need a human", () => {
    expect(alertOf(q({ lane: "needs_you", status: "awaiting_approval" }), now)?.text).toBe("Waiting for your approval");
    expect(alertOf(q({ lane: "needs_you", status: "needs_input", needsHumanReason: "step build failed" }), now)?.text).toBe("Needs you: step build failed");
    expect(alertOf(q({ lane: "needs_you", status: "ci_red" }), now)?.text).toBe("Waiting for your action");
    expect(alertOf(q({ lane: "waiting", status: "awaiting_approval" }), now)?.text).toBe("Waiting for your approval");
    expect(alertOf(q({ lane: "waiting", status: "awaiting_answers" }), now)?.text).toBe("Waiting for your answers");
  });

  it("reports quiet waiting, retrying, paused and idle quests only after the stall window", () => {
    const old = now - STALL_AFTER_MS - 1000;
    expect(alertOf(q({ status: "waiting", lane: "waiting", updatedAt: now - 1000 }), now)).toBeNull();
    expect(alertOf(q({ status: "waiting", lane: "waiting", updatedAt: old }), now)?.text).toStartWith("Waiting for events with no response for");
    expect(alertOf(q({ status: "retrying", lane: "waiting", updatedAt: old }), now)?.text).toStartWith("Still retrying after");
    expect(alertOf(q({ status: "paused", lane: "waiting", updatedAt: old }), now)?.text).toStartWith("Paused for");
    expect(alertOf(q({ status: "idle", activity: "idle", updatedAt: old }), now)?.text).toStartWith("No progress for");
    expect(alertOf(q({ status: "idle", activity: "idle", startedAt: null, updatedAt: old }), now)).toBeNull();
    expect(alertOf(q({ status: "working", updatedAt: old }), now)).toBeNull();
  });

  it("ignores completed and terminated quests including stale waiting details", () => {
    expect(alertOf(q({ lane: "done", status: "done", needsHumanReason: "x" }), now)).toBeNull();
    expect(alertOf(q({ lane: "terminated", status: "terminated", needsHumanReason: "x" }), now)).toBeNull();
    expect(alertOf(q({ lane: "terminated", status: "idle", updatedAt: 0 }), now)).toBeNull();
  });

  it("alerts once per stuck state and again after the quest recovers and gets stuck again", () => {
    const seen = new Set<string>();
    const stuck = q({ lane: "needs_you", status: "awaiting_approval" });
    expect(newAlerts([stuck], now, seen).map((a) => a.questId)).toEqual(["q1"]);
    expect(newAlerts([{ ...stuck, updatedAt: now + 1 }], now, seen)).toEqual([]);
    expect(newAlerts([q({})], now, seen)).toEqual([]);
    expect(seen.size).toBe(0);
    expect(newAlerts([stuck], now, seen)).toHaveLength(1);
  });
});
