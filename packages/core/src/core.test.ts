import { describe, expect, it } from "bun:test";
import {
  Lifecycle,
  Store,
  checkBudget,
  decideMerge,
  deriveStatus,
  expandAnswers,
  formatWorktreeList,
  laneOf,
  parseConfig,
  parseQuestions,
  parseWorktreeList,
  planWorktreeSwitch,
  resolveWorktree,
  stepFactsOf,
  type WorktreeEntry,
  type WorktreeSwitchInput,
} from "./index.js";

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

const QUESTIONS = [
  "1. Which storage?",
  "A) sqlite",
  "B) postgres",
  "Recommended: A",
  "2. Add a cache layer",
  "A) yes",
  "B) no",
  "Recommended: B",
].join("\n");

describe("grill questions", () => {
  it("parses numbered questions with lettered options and a recommendation", () => {
    const qs = parseQuestions(QUESTIONS);
    expect(qs).toHaveLength(2);
    expect(qs[0]).toEqual({
      number: 1,
      text: "Which storage?",
      options: [
        { key: "A", label: "sqlite" },
        { key: "B", label: "postgres" },
      ],
      recommended: "A",
    });
    expect(qs[1]?.recommended).toBe("B");
  });

  it("expands shorthand selections and custom answers", () => {
    const out = expandAnswers(parseQuestions(QUESTIONS), "1B; 2: only for reads");
    expect(out).toBe("1. Which storage? -> postgres\n2. Add a cache layer -> only for reads");
  });

  it("falls back to the recommendation for unanswered questions", () => {
    expect(expandAnswers(parseQuestions(QUESTIONS), "1A")).toBe("1. Which storage? -> sqlite\n2. Add a cache layer -> no");
  });

  it("leaves free text untouched", () => {
    expect(expandAnswers(parseQuestions(QUESTIONS), "yes all")).toBe("yes all");
  });
});

describe("lifecycle.switchWorktree", () => {
  it("repoints the quest, clears sessions and records an event", () => {
    const store = new Store();
    const life = new Lifecycle(store);
    const id = life.createQuest(store.addRepo("/tmp/repo", "repo"), "do it");
    life.setWorkspace(id, "/wt/old", "s1");
    life.setPlanSession(id, "p1");
    life.switchWorktree(id, "/wt/new", "arise/other");
    const q = store.mustQuest(id);
    expect(q).toMatchObject({ worktree: "/wt/new", branch: "arise/other", session_id: null, plan_session_id: null });
    expect(store.events(id).at(-1)).toMatchObject({ kind: "worktree_switched", detail: "/wt/old -> /wt/new" });
  });

  it("records none as the old worktree for a quest that never started", () => {
    const store = new Store();
    const life = new Lifecycle(store);
    const id = life.createQuest(store.addRepo("/tmp/repo", "repo"), "do it");
    life.switchWorktree(id, "/wt/new", "arise/other");
    expect(store.events(id).at(-1)?.detail).toBe("none -> /wt/new");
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
    quest: { worktree: "/wt/repo/arise_fix-bug", terminated: 0, merged: 0, pushed: 0, activity: "idle" },
    hasPr: false,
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
    const quest = { worktree: null, terminated: 0, merged: 0, pushed: 0, activity: "idle" };
    expect(planWorktreeSwitch(input({ quest })).kind).toBe("switch");
  });
  it("refuses terminated and merged quests even when confirmed", () => {
    const idleQuest = { worktree: "/wt/repo/arise_fix-bug", pushed: 0, activity: "idle" };
    expect(refuse({ quest: { ...idleQuest, terminated: 1, merged: 0 }, confirm: true })).toEqual({
      kind: "refuse",
      reason: "quest is terminated",
    });
    expect(refuse({ quest: { ...idleQuest, terminated: 0, merged: 1 }, confirm: true })).toEqual({
      kind: "refuse",
      reason: "quest is already merged",
    });
  });
  it("refuses pushed quests and quests with a PR even when confirmed", () => {
    const quest = { worktree: "/wt/repo/arise_fix-bug", terminated: 0, merged: 0, pushed: 1, activity: "idle" };
    expect(refuse({ quest, confirm: true }).kind).toBe("refuse");
    expect(refuse({ hasPr: true, confirm: true }).kind).toBe("refuse");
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
    const quest = { worktree: "/wt/repo/arise_fix-bug", terminated: 0, merged: 0, pushed: 0, activity: "active" };
    expect(refuse({ quest })).toEqual({ kind: "confirm", reasons: ["quest is running; its agent will be stopped"] });
  });
  it("asks for confirmation when the current worktree is dirty", () => {
    expect(refuse({ dirty: true })).toEqual({ kind: "confirm", reasons: ["current worktree has uncommitted changes"] });
  });
  it("lists both reasons when running and dirty", () => {
    const quest = { worktree: "/wt/repo/arise_fix-bug", terminated: 0, merged: 0, pushed: 0, activity: "active" };
    const plan = refuse({ quest, dirty: true });
    expect(plan.kind === "confirm" && plan.reasons).toHaveLength(2);
  });
  it("switches with abort when a running quest is confirmed", () => {
    const quest = { worktree: "/wt/repo/arise_fix-bug", terminated: 0, merged: 0, pushed: 0, activity: "active" };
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
    const s = deriveStatus({ ...base, approvalWait: true });
    expect(s).toBe("awaiting_approval");
    expect(laneOf(s)).toBe("needs_you");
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
    expect(stepFactsOf(defs, [{ step_id: "a", status: "wait" }])).toEqual({ approvalWait: true, stepsComplete: false });
    expect(
      stepFactsOf(defs, [
        { step_id: "a", status: "success" },
        { step_id: "b", status: "success" },
      ]),
    ).toEqual({
      approvalWait: false,
      stepsComplete: true,
    });
    expect(stepFactsOf([], [])).toEqual({ approvalWait: false, stepsComplete: false });
  });
});
