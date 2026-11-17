import { basename } from "node:path";
import type { WorktreeEntry } from "./ports.js";
import type { QuestRow } from "./store.js";

export interface WorktreeSwitchInput {
  quest: Pick<QuestRow, "worktree" | "terminated" | "merged" | "pushed" | "activity">;
  hasPr: boolean;
  worktrees: WorktreeEntry[];
  target: string;
  baseBranch: string;
  usedByOthers: ReadonlySet<string>;
  dirty: boolean;
  confirm: boolean;
}

export type WorktreeSwitchPlan =
  | { kind: "switch"; dir: string; branch: string; abort: boolean }
  | { kind: "confirm"; reasons: string[] }
  | { kind: "refuse"; reason: string };

export interface WorktreeListItem {
  dir: string;
  branch: string | null;
  head: string;
  current: boolean;
  usedBy: string | null;
}

export interface ParsedWorktreeLine {
  index: number;
  current: boolean;
  name: string;
  branch: string;
  usedBy: string | null;
}

type Resolution = { kind: "found"; entry: WorktreeEntry } | { kind: "missing" } | { kind: "ambiguous" };

function refsOf(entry: WorktreeEntry): string[] {
  return entry.branch === null ? [entry.dir, basename(entry.dir)] : [entry.dir, basename(entry.dir), entry.branch];
}

function pick(hits: WorktreeEntry[]): Resolution | undefined {
  const [first] = hits;
  if (first === undefined) return undefined;
  if (hits.length > 1) return { kind: "ambiguous" };
  return { kind: "found", entry: first };
}

export function resolveWorktree(worktrees: WorktreeEntry[], target: string): Resolution {
  if (target === "") return { kind: "missing" };
  const exact = pick(worktrees.filter((w) => refsOf(w).includes(target)));
  if (exact !== undefined) return exact;
  const prefix = pick(worktrees.filter((w) => refsOf(w).some((r) => r.startsWith(target))));
  return prefix ?? { kind: "missing" };
}

function hardRefusal(input: WorktreeSwitchInput): string | undefined {
  if (input.quest.terminated > 0) return "quest is terminated";
  if (input.quest.merged > 0) return "quest is already merged";
  if (input.quest.pushed > 0 || input.hasPr) return "quest already pushed or has a PR; its branch cannot change";
  return undefined;
}

function targetRefusal(input: WorktreeSwitchInput, dir: string, branch: string): string | undefined {
  if (dir === input.quest.worktree) return "target is already the quest's current worktree";
  if (branch === input.baseBranch) return `target is the base branch ${input.baseBranch}`;
  if (input.usedByOthers.has(dir)) return "target worktree is used by another quest in progress";
  return undefined;
}

export function planWorktreeSwitch(input: WorktreeSwitchInput): WorktreeSwitchPlan {
  const blocked = hardRefusal(input);
  if (blocked !== undefined) return { kind: "refuse", reason: blocked };
  const found = resolveWorktree(input.worktrees, input.target);
  switch (found.kind) {
    case "missing":
      return { kind: "refuse", reason: `no worktree matches ${input.target}` };
    case "ambiguous":
      return { kind: "refuse", reason: `${input.target} matches more than one worktree` };
    case "found":
      break;
  }
  const branch = found.entry.branch;
  if (branch === null) return { kind: "refuse", reason: "target worktree has a detached HEAD" };
  const refusal = targetRefusal(input, found.entry.dir, branch);
  if (refusal !== undefined) return { kind: "refuse", reason: refusal };
  const running = input.quest.activity === "active";
  const reasons: string[] = [];
  if (running) reasons.push("quest is running; its agent will be stopped");
  if (input.dirty) reasons.push("current worktree has uncommitted changes");
  if (reasons.length > 0 && !input.confirm) return { kind: "confirm", reasons };
  return { kind: "switch", dir: found.entry.dir, branch, abort: running };
}

export function formatWorktreeList(items: WorktreeListItem[]): string {
  if (items.length === 0) return "no worktrees";
  return items
    .map((w, i) => {
      const used = w.usedBy === null ? "" : ` (used by ${w.usedBy.slice(0, 8)})`;
      return `${String(i + 1)}. ${w.current ? "*" : "-"} ${basename(w.dir)} (${w.branch ?? "detached"})${used}`;
    })
    .join("\n");
}

const LINE = /^(\d+)\. ([*-]) (\S+) \((\S+)\)(?: \(used by ([0-9a-f]+)\))?$/;

export function parseWorktreeList(text: string): ParsedWorktreeLine[] {
  return text.split("\n").flatMap((line) => {
    const m = LINE.exec(line);
    if (m === null) return [];
    return [{ index: Number(m[1]) - 1, current: m[2] === "*", name: m[3] ?? "", branch: m[4] ?? "", usedBy: m[5] ?? null }];
  });
}
