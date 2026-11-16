import { describe, expect, it } from "vitest";
import { checkBudget, decideMerge, deriveStatus, laneOf, parseConfig } from "./index.js";

const base = { terminated: false, merged: false, needsHuman: false, activity: "active" as const };

describe("deriveStatus", () => {
  it("merged wins", () => expect(deriveStatus({ ...base, merged: true, needsHuman: true })).toBe("cleared"));
  it("needs human over pr state", () => {
    const s = deriveStatus({
      ...base,
      needsHuman: true,
      pr: { draft: false, ciState: "failure", changesRequested: false, conflict: false, approved: false, reviewPending: false },
    });
    expect(s).toBe("needs_input");
    expect(laneOf(s)).toBe("needs_you");
  });
  it("mergeable when green and approved", () => {
    const s = deriveStatus({
      ...base,
      pr: { draft: false, ciState: "success", changesRequested: false, conflict: false, approved: true, reviewPending: false },
    });
    expect(laneOf(s)).toBe("ready_to_merge");
  });
  it("working without pr", () => expect(deriveStatus(base)).toBe("working"));
});

describe("decideMerge", () => {
  const cfg = parseConfig("").merge;
  const ok = { ciGreen: true, reviewApproved: true, verifyPassed: true, changedFiles: [{ path: "src/a.ts", additions: 10, deletions: 2 }] };
  it("allows clean change", () => expect(decideMerge(ok, cfg).allow).toBe(true));
  it("blocks protected path", () => {
    const d = decideMerge({ ...ok, changedFiles: [{ path: ".github/workflows/x.yml", additions: 1, deletions: 0 }] }, cfg);
    expect(d.allow).toBe(false);
  });
  it("blocks big diff", () => {
    const d = decideMerge({ ...ok, changedFiles: [{ path: "a.ts", additions: 500, deletions: 0 }] }, cfg);
    expect(d.allow).toBe(false);
  });
});

describe("checkBudget", () => {
  const l = parseConfig("").limits;
  const s = { questCostUsd: 0, dayCostUsd: 0, questMinutes: 0, fixLoops: 0, stopFilePresent: false };
  it("ok", () => expect(checkBudget(s, l).ok).toBe(true));
  it("stop file", () => expect(checkBudget({ ...s, stopFilePresent: true }, l).ok).toBe(false));
  it("daily cap", () => expect(checkBudget({ ...s, dayCostUsd: 20 }, l).ok).toBe(false));
});
