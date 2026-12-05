import { describe, expect, it } from "bun:test";
import { type WorktreeSwitchInput, planWorktreeSwitch, resolveWorktree } from "./switch.js";
import type { WorktreeEntry } from "./worktree.js";

const WT: WorktreeEntry[] = [
  { dir: "/wt/repo/arise_add-power", branch: "arise/add-power", head: "a" },
  { dir: "/wt/repo/arise_add-sqrt", branch: "arise/add-sqrt", head: "b" },
  { dir: "/wt/repo/arise_fix-bug", branch: "arise/fix-bug", head: "c" },
  { dir: "/wt/repo/scratch", branch: "main", head: "d" },
  { dir: "/wt/repo/detached", branch: null, head: "e" },
];

function input(over: Partial<WorktreeSwitchInput> = {}): WorktreeSwitchInput {
  return {
    quest: { workdir: "/wt/repo/arise_fix-bug", terminated: 0, completed: 0, published: 0, activity: "idle" },
    worktrees: WT,
    target: "arise_add-power",
    baseBranch: "main",
    usedByOthers: new Set<string>(),
    dirty: false,
    runningStep: false,
    confirm: false,
    ...over,
  };
}

describe("resolveWorktree", () => {
  it("matches path, folder and branch exactly", () => {
    expect(resolveWorktree(WT, "/wt/repo/arise_add-sqrt")).toMatchObject({ kind: "found", entry: { head: "b" } });
    expect(resolveWorktree(WT, "arise_add-sqrt")).toMatchObject({ kind: "found", entry: { head: "b" } });
    expect(resolveWorktree(WT, "arise/add-sqrt")).toMatchObject({ kind: "found", entry: { head: "b" } });
  });
  it("prefers an exact match over a longer prefix match", () => {
    const list: WorktreeEntry[] = [
      { dir: "/wt/repo/a", branch: "x", head: "1" },
      { dir: "/wt/repo/ab", branch: "y", head: "2" },
    ];
    expect(resolveWorktree(list, "a")).toMatchObject({ kind: "found", entry: { head: "1" } });
  });
  it("falls back to a unique prefix", () => {
    expect(resolveWorktree(WT, "arise_fix")).toMatchObject({ kind: "found", entry: { head: "c" } });
    expect(resolveWorktree(WT, "arise/fix")).toMatchObject({ kind: "found", entry: { head: "c" } });
  });
  it("reports ambiguous and missing targets", () => {
    expect(resolveWorktree(WT, "arise_add")).toEqual({ kind: "ambiguous" });
    expect(resolveWorktree(WT, "nothing")).toEqual({ kind: "missing" });
    expect(resolveWorktree(WT, "")).toEqual({ kind: "missing" });
  });
  it("treats an entry matching by several refs as one hit", () => {
    expect(resolveWorktree(WT, "/wt/repo/arise_add-p")).toMatchObject({ kind: "found", entry: { head: "a" } });
  });
});

describe("planWorktreeSwitch", () => {
  const refuse = (over: Partial<WorktreeSwitchInput>) => planWorktreeSwitch(input(over));

  it("switches an idle clean quest without abort", () => {
    expect(planWorktreeSwitch(input())).toEqual({
      kind: "switch",
      dir: "/wt/repo/arise_add-power",
      branch: "arise/add-power",
      abort: false,
    });
  });
  it("switches a quest that has no worktree yet", () => {
    const quest = { workdir: null, terminated: 0, completed: 0, published: 0, activity: "idle" };
    expect(planWorktreeSwitch(input({ quest })).kind).toBe("switch");
  });
  it("refuses terminated and completed quests even when confirmed", () => {
    const idleQuest = { workdir: "/wt/repo/arise_fix-bug", published: 0, activity: "idle" };
    expect(refuse({ quest: { ...idleQuest, terminated: 1, completed: 0 }, confirm: true })).toEqual({
      kind: "refuse",
      reason: "quest is terminated",
    });
    expect(refuse({ quest: { ...idleQuest, terminated: 0, completed: 1 }, confirm: true })).toEqual({
      kind: "refuse",
      reason: "quest is already completed",
    });
  });
  it("refuses pushed quests even when confirmed", () => {
    const quest = { workdir: "/wt/repo/arise_fix-bug", terminated: 0, completed: 0, published: 1, activity: "idle" };
    expect(refuse({ quest, confirm: true }).kind).toBe("refuse");
  });
  it("refuses unknown and ambiguous targets", () => {
    expect(refuse({ target: "nothing" })).toEqual({ kind: "refuse", reason: "no worktree matches nothing" });
    expect(refuse({ target: "arise_add" })).toEqual({ kind: "refuse", reason: "arise_add matches more than one worktree" });
  });
  it("refuses a detached target", () => {
    expect(refuse({ target: "detached" })).toEqual({ kind: "refuse", reason: "target worktree has a detached HEAD" });
  });
  it("refuses the current worktree", () => {
    expect(refuse({ target: "arise_fix-bug" })).toEqual({ kind: "refuse", reason: "target is already the quest's current worktree" });
  });
  it("refuses the base branch even when confirmed", () => {
    expect(refuse({ target: "scratch", runningStep: true, confirm: true })).toEqual({
      kind: "refuse",
      reason: "target is the base branch main",
    });
  });
  it("refuses a worktree used by another quest in progress", () => {
    const usedByOthers = new Set(["/wt/repo/arise_add-power"]);
    expect(refuse({ usedByOthers, confirm: true }).kind).toBe("refuse");
  });
  it("asks for confirmation when the quest is running", () => {
    const quest = { workdir: "/wt/repo/arise_fix-bug", terminated: 0, completed: 0, published: 0, activity: "active" };
    expect(refuse({ quest })).toEqual({ kind: "confirm", reasons: ["quest is running; its agent will be stopped"] });
  });
  it("asks for confirmation when a step is running without an active agent", () => {
    expect(refuse({ runningStep: true })).toEqual({ kind: "confirm", reasons: ["quest is running a step"] });
  });
  it("includes the dirty warning while a step is running", () => {
    expect(refuse({ runningStep: true, dirty: true })).toEqual({
      kind: "confirm",
      reasons: ["quest is running a step", "current worktree has uncommitted changes"],
    });
  });
  it("switches without abort when a running step is confirmed without an active agent", () => {
    expect(refuse({ runningStep: true, confirm: true })).toEqual({
      kind: "switch",
      dir: "/wt/repo/arise_add-power",
      branch: "arise/add-power",
      abort: false,
    });
  });
  it("asks for confirmation when the current worktree is dirty", () => {
    expect(refuse({ dirty: true })).toEqual({ kind: "confirm", reasons: ["current worktree has uncommitted changes"] });
  });
  it("lists both reasons when running and dirty", () => {
    const quest = { workdir: "/wt/repo/arise_fix-bug", terminated: 0, completed: 0, published: 0, activity: "active" };
    const plan = refuse({ quest, dirty: true });
    expect(plan.kind === "confirm" && plan.reasons).toHaveLength(2);
  });
  it("switches with abort when a running quest is confirmed", () => {
    const quest = { workdir: "/wt/repo/arise_fix-bug", terminated: 0, completed: 0, published: 0, activity: "active" };
    expect(refuse({ quest, confirm: true })).toEqual({
      kind: "switch",
      dir: "/wt/repo/arise_add-power",
      branch: "arise/add-power",
      abort: true,
    });
  });
  it("switches without abort when only dirty and confirmed", () => {
    expect(refuse({ dirty: true, confirm: true })).toMatchObject({ kind: "switch", abort: false });
  });
});
