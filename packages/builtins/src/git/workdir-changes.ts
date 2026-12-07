import { runManagedCommand } from "@arise/sdk";
import { lstat, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { EVIDENCE_DIR } from "../evidence.js";
import { baseRef } from "./base.js";
import { git } from "./exec.js";
import type { ChangeKind, ChangeState, FileChange, WorkdirChanges } from "./workdir-types.js";

export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
export const SCOPE = ["--", ".", `:(exclude)${EVIDENCE_DIR}`];
const COUNT_LIMIT = 1_000_000;

export interface Comparison {
  base: string;
  mergeBase: string;
  head: string | null;
}

export async function isGitWorkdir(dir: string): Promise<boolean> {
  const r = await git(dir, ["rev-parse", "--show-toplevel"], false);
  if (r.exitCode !== 0) return false;
  return (await realpath(r.stdout.trim())) === (await realpath(dir));
}

export async function comparisonOf(dir: string, base: string): Promise<Comparison> {
  const found = await git(dir, ["rev-parse", "--verify", "--quiet", "HEAD"], false);
  const head = found.exitCode === 0 ? found.stdout.trim() : null;
  const ref = await baseRef(dir, base);
  if (head === null) return { base: ref, mergeBase: EMPTY_TREE, head };
  const mb = await git(dir, ["merge-base", ref, "HEAD"], false);
  return { base: ref, mergeBase: mb.exitCode === 0 ? mb.stdout.trim() : head, head };
}

function tokens(out: string): string[] {
  return out.split("\0").filter((t) => t !== "");
}

const KINDS: Record<string, ChangeKind> = {
  A: "added",
  C: "added",
  D: "deleted",
  M: "modified",
  R: "renamed",
  T: "typechange",
  U: "conflicted",
};

interface Entry {
  path: string;
  from: string | null;
  kind: ChangeKind;
}

export function parseNameStatus(out: string): Entry[] {
  const list = tokens(out);
  const entries: Entry[] = [];
  for (let i = 0; i < list.length; ) {
    const status = list[i] ?? "";
    const kind = KINDS[status.charAt(0)] ?? "modified";
    const paired = status.startsWith("R") || status.startsWith("C");
    const from = paired ? (list[i + 1] ?? null) : null;
    const path = list[paired ? i + 2 : i + 1] ?? "";
    entries.push({ path, from: status.startsWith("R") ? from : null, kind });
    i += paired ? 3 : 2;
  }
  return entries;
}

interface Stat {
  added: number;
  deleted: number;
  binary: boolean;
}

export function parseNumstat(out: string): Map<string, Stat> {
  const list = out.split("\0");
  const stats = new Map<string, Stat>();
  for (let i = 0; i < list.length; ) {
    const parts = (list[i] ?? "").split("\t");
    const renamed = parts.length >= 3 && parts[2] === "";
    const path = renamed ? (list[i + 2] ?? "") : parts.slice(2).join("\t");
    if (path !== "") stats.set(path, statOf(parts));
    i += renamed ? 3 : 1;
  }
  return stats;
}

function statOf(parts: string[]): Stat {
  if (parts[0] === "-") return { added: 0, deleted: 0, binary: true };
  return { added: Number(parts[0]), deleted: Number(parts[1]), binary: false };
}

async function nameSet(dir: string, args: string[]): Promise<Set<string>> {
  return new Set(tokens((await git(dir, ["diff", "--name-only", "-z", ...args, ...SCOPE], false)).stdout));
}

export async function untrackedPaths(dir: string): Promise<string[]> {
  return tokens((await git(dir, ["ls-files", "--others", "--exclude-standard", "-z", ...SCOPE], false)).stdout);
}

export function isBinary(bytes: Uint8Array): boolean {
  return bytes.subarray(0, 8000).includes(0);
}

function lineCount(text: string): number {
  if (text === "") return 0;
  const lines = text.split("\n").length;
  return text.endsWith("\n") ? lines - 1 : lines;
}

async function untrackedChange(dir: string, path: string): Promise<FileChange> {
  const base: FileChange = { path, from: null, kind: "untracked", state: "pending", added: 0, deleted: 0, binary: false };
  const info = await lstat(join(dir, path));
  if (!info.isFile() || info.size > COUNT_LIMIT) return base;
  const bytes = await readFile(join(dir, path));
  if (isBinary(bytes)) return { ...base, binary: true };
  return { ...base, added: lineCount(new TextDecoder().decode(bytes)) };
}

async function inBatches<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += 64) out.push(...(await Promise.all(items.slice(i, i + 64).map(run))));
  return out;
}

function stateOf(entry: Entry, saved: Set<string>, pending: Set<string>): ChangeState {
  const has = (set: Set<string>) => set.has(entry.path) || (entry.from !== null && set.has(entry.from));
  const inSaved = has(saved);
  const inPending = has(pending);
  if (inSaved && inPending) return "both";
  return inSaved ? "saved" : "pending";
}

async function trackedChanges(dir: string, cmp: Comparison): Promise<FileChange[]> {
  const [status, numstat, conflicts, saved, pending] = await Promise.all([
    git(dir, ["diff", "--name-status", "-z", "-M", cmp.mergeBase, ...SCOPE], false),
    git(dir, ["diff", "--numstat", "-z", "-M", cmp.mergeBase, ...SCOPE], false),
    nameSet(dir, ["--diff-filter=U"]),
    cmp.head === null ? Promise.resolve(new Set<string>()) : nameSet(dir, ["-M", cmp.mergeBase, cmp.head]),
    cmp.head === null ? Promise.resolve(new Set<string>()) : nameSet(dir, [cmp.head]),
  ]);
  const stats = parseNumstat(numstat.stdout);
  return parseNameStatus(status.stdout).map((entry) => {
    const stat = stats.get(entry.path) ?? { added: 0, deleted: 0, binary: false };
    const kind = conflicts.has(entry.path) ? "conflicted" : entry.kind;
    const state = cmp.head === null ? "pending" : stateOf(entry, saved, pending);
    return { path: entry.path, from: entry.from, kind, state, ...stat };
  });
}

export async function listChanges(dir: string, cmp: Comparison, limit: number): Promise<WorkdirChanges> {
  const tracked = await trackedChanges(dir, cmp);
  const known = new Set(tracked.map((c) => c.path));
  const room = Math.max(0, limit - tracked.length);
  const untracked = (await untrackedPaths(dir)).filter((p) => !known.has(p));
  const counted = await inBatches(untracked.slice(0, room), (p) => untrackedChange(dir, p));
  const files = [...tracked.slice(0, limit), ...counted].sort((a, b) => a.path.localeCompare(b.path));
  const truncated = tracked.length + untracked.length > limit;
  return { base: cmp.base, mergeBase: cmp.mergeBase, head: cmp.head, files, truncated };
}

export async function ignoredOf(dir: string, paths: string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const r = await runManagedCommand(["git", "check-ignore", "-z", "--stdin"], { cwd: dir, reject: false, input: paths.join("\0") });
  return new Set(tokens(r.stdout));
}
