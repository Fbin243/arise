import { describe, expect, it } from "bun:test";
import {
  Lifecycle,
  Store,
  checkBudget,
  deriveDisplay,
  deriveStatus,
  formatWorktreeList,
  parseConfig,
  parseWorktreeList,
  planWorktreeSwitch,
  resolveWorktree,
  stepFactsOf,
  type WorktreeEntry,
  type WorktreeSwitchInput,
} from "./index.js";

const base = { terminated: false, completed: false, needsHuman: false, activity: "active" as const };

describe("deriveDisplay", () => {
  it("completed wins", () => expect(deriveStatus({ ...base, completed: true, needsHuman: true })).toBe("cleared"));
  it("needs human over an integration hint", () => {
    const d = deriveDisplay({ ...base, needsHuman: true, hint: { status: "ci_failed", lane: "waiting" } });
    expect(d).toEqual({ status: "needs_input", lane: "needs_you" });
  });
  it("a needs_you hint wins over needs_input", () => {
    const d = deriveDisplay({ ...base, needsHuman: true, hint: { status: "awaiting_plan", lane: "needs_you" } });
    expect(d).toEqual({ status: "awaiting_plan", lane: "needs_you" });
  });
  it("uses the hint status and lane when nothing blocks", () => {
    expect(deriveDisplay({ ...base, hint: { status: "mergeable", lane: "ready" } })).toEqual({ status: "mergeable", lane: "ready" });
  });
  it("waiting steps show a waiting lane", () =>
    expect(deriveDisplay({ ...base, waiting: true })).toEqual({ status: "waiting", lane: "waiting" }));
  it("working without hints", () => expect(deriveStatus(base)).toBe("working"));
});

describe("checkBudget", () => {
  const l = parseConfig("").limits;
  const s = { questCostUsd: 0, dayCostUsd: 0, questMinutes: 0, fixLoops: 0, stopFilePresent: false };
  it("ok", () => expect(checkBudget(s, l).ok).toBe(true));
  it("stop file", () => expect(checkBudget({ ...s, stopFilePresent: true }, l).ok).toBe(false));
  it("daily cap", () => expect(checkBudget({ ...s, dayCostUsd: 20 }, l).ok).toBe(false));
});

describe("lifecycle.rename", () => {
  it("gives quests with the same slug different branches", () => {
    const store = new Store();
    const life = new Lifecycle(store);
    const repo = store.repos.add("/tmp/repo", "repo");
    const a = life.createQuest(repo, "do it", "p");
    const b = life.createQuest(repo, "do it again", "p");
    expect(life.rename(a, "Fix Ticket API")).toBe(true);
    expect(life.rename(b, "Fix Ticket API")).toBe(true);
    expect(store.quests.must(a).branch).toBe(`arise/fix-ticket-api-${a.slice(0, 8)}`);
    expect(store.quests.must(b).branch).toBe(`arise/fix-ticket-api-${b.slice(0, 8)}`);
    expect(store.quests.must(a).branch).not.toBe(store.quests.must(b).branch);
    expect(store.quests.must(a).slug).toBe("fix-ticket-api");
  });
});

describe("lifecycle.switchWorktree", () => {
  it("repoints the quest, clears sessions and records an event", () => {
    const store = new Store();
    const life = new Lifecycle(store);
    const id = life.createQuest(store.repos.add("/tmp/repo", "repo"), "do it", "p");
    life.setWorkspace(id, "/wt/old", "s1");
    store.stepState.setSession(id, "plan", "p1");
    store.facts.set(id, "pr.number", 4);
    life.switchWorktree(id, "/wt/new", "arise/other");
    const q = store.quests.must(id);
    expect(q).toMatchObject({ worktree: "/wt/new", branch: "arise/other", session_id: null });
    expect(store.facts.all(id)).toEqual({ "pr.number": 4 });
    expect(store.questEvents.list(id).at(-1)).toMatchObject({ kind: "worktree_switched", detail: "/wt/old -> /wt/new" });
  });

  it("records none as the old worktree for a quest that never started", () => {
    const store = new Store();
    const life = new Lifecycle(store);
    const id = life.createQuest(store.repos.add("/tmp/repo", "repo"), "do it", "p");
    life.switchWorktree(id, "/wt/new", "arise/other");
    expect(store.questEvents.list(id).at(-1)?.detail).toBe("none -> /wt/new");
  });
});

const WT: WorktreeEntry[] = [
  { dir: "/wt/repo/arise_add-power", branch: "arise/add-power", head: "a" },
  { dir: "/wt/repo/arise_add-sqrt", branch: "arise/add-sqrt", head: "b" },
  { dir: "/wt/repo/arise_fix-bug", branch: "arise/fix-bug", head: "c" },
  { dir: "/wt/repo/scratch", branch: "main", head: "d" },
  { dir: "/wt/repo/detached", branch: null, head: "e" },
];

function input(over: Partial<WorktreeSwitchInput> = {}): WorktreeSwitchInput {
  return {
    quest: { worktree: "/wt/repo/arise_fix-bug", terminated: 0, completed: 0, pushed: 0, activity: "idle" },
    worktrees: WT,
    target: "arise_add-power",
    baseBranch: "main",
    usedByOthers: new Set<string>(),
    dirty: false,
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
    const quest = { worktree: null, terminated: 0, completed: 0, pushed: 0, activity: "idle" };
    expect(planWorktreeSwitch(input({ quest })).kind).toBe("switch");
  });
  it("refuses terminated and completed quests even when confirmed", () => {
    const idleQuest = { worktree: "/wt/repo/arise_fix-bug", pushed: 0, activity: "idle" };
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
    const quest = { worktree: "/wt/repo/arise_fix-bug", terminated: 0, completed: 0, pushed: 1, activity: "idle" };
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
    expect(refuse({ target: "scratch", confirm: true })).toEqual({ kind: "refuse", reason: "target is the base branch main" });
  });
  it("refuses a worktree used by another quest in progress", () => {
    const usedByOthers = new Set(["/wt/repo/arise_add-power"]);
    expect(refuse({ usedByOthers, confirm: true }).kind).toBe("refuse");
  });
  it("asks for confirmation when the quest is running", () => {
    const quest = { worktree: "/wt/repo/arise_fix-bug", terminated: 0, completed: 0, pushed: 0, activity: "active" };
    expect(refuse({ quest })).toEqual({ kind: "confirm", reasons: ["quest is running; its agent will be stopped"] });
  });
  it("asks for confirmation when the current worktree is dirty", () => {
    expect(refuse({ dirty: true })).toEqual({ kind: "confirm", reasons: ["current worktree has uncommitted changes"] });
  });
  it("lists both reasons when running and dirty", () => {
    const quest = { worktree: "/wt/repo/arise_fix-bug", terminated: 0, completed: 0, pushed: 0, activity: "active" };
    const plan = refuse({ quest, dirty: true });
    expect(plan.kind === "confirm" && plan.reasons).toHaveLength(2);
  });
  it("switches with abort when a running quest is confirmed", () => {
    const quest = { worktree: "/wt/repo/arise_fix-bug", terminated: 0, completed: 0, pushed: 0, activity: "active" };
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

describe("worktree list text", () => {
  it("round-trips through format and parse", () => {
    const text = formatWorktreeList([
      { dir: "/wt/repo/arise_a", branch: "arise/a", head: "1", current: true, usedBy: null },
      { dir: "/wt/repo/arise_b", branch: "arise/b", head: "2", current: false, usedBy: "12345678-aaaa" },
      { dir: "/wt/repo/arise_c", branch: "arise/c", head: "3", current: false, usedBy: null },
    ]);
    expect(text).toContain("1. * arise_a (arise/a)");
    expect(text).toContain("(used by 12345678)");
    expect(parseWorktreeList(text)).toEqual([
      { index: 0, current: true, name: "arise_a", branch: "arise/a", usedBy: null },
      { index: 1, current: false, name: "arise_b", branch: "arise/b", usedBy: "12345678" },
      { index: 2, current: false, name: "arise_c", branch: "arise/c", usedBy: null },
    ]);
  });
  it("handles empty lists and unrelated lines", () => {
    expect(formatWorktreeList([])).toBe("no worktrees");
    expect(parseWorktreeList("no worktrees")).toEqual([]);
  });
});

describe("step derived status", () => {
  it("approval wait goes to needs_you", () => {
    expect(deriveDisplay({ ...base, approvalWait: true })).toEqual({ status: "awaiting_approval", lane: "needs_you" });
  });
  it("complete pipeline without merge is cleared", () => {
    expect(deriveStatus({ ...base, stepsComplete: true })).toBe("cleared");
  });
  it("terminated beats complete", () => {
    expect(deriveStatus({ ...base, terminated: true, stepsComplete: true })).toBe("terminated");
  });
  it("derives step facts from rows", () => {
    const defs = [
      { id: "a", kind: "approval" },
      { id: "b", kind: "notify" },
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

describe("titleOf", () => {
  it("uses a short first non-empty line", async () => {
    const { titleOf } = await import("./lifecycle.js");
    expect(titleOf("\n  Fix login  \nmore detail")).toBe("Fix login");
    expect(titleOf("word ".repeat(40)).length).toBeLessThanOrEqual(72);
  });
});
