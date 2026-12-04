import {
  AUTO_BASE,
  type Comparison,
  comparisonOf,
  type ContentRev,
  type FileContent,
  type FilePatch,
  isGitWorkdir,
  listChanges,
  listEntries,
  readContent,
  readPatch,
  resolveInside,
  requireFile,
  type TreeEntry,
  UnsafePathError,
  type WorkdirChanges,
  branchComparison,
  resolveRevision,
  revisionChanges,
  revisionPatch,
} from "@arise/builtins";
import { stat } from "node:fs/promises";
import type { QuestService } from "./quest-service.js";
import { HttpError } from "./registry-store.js";
import { workdirRange } from "./workdir-ranges.js";

export const WORKDIR_LIMITS = { files: 5000, entries: 5000, diffLines: 20_000, bytes: 1_000_000 };

export interface Workdir {
  questId: string;
  dir: string;
  base: string;
  vcs: boolean;
}

export type ChangesView =
  | { available: false }
  | { available: true; vcs: false; readOnly: false }
  | ({ available: true; vcs: true; readOnly: boolean } & WorkdirChanges);

export type TreeView = { available: false } | { available: true; vcs: boolean; path: string; entries: TreeEntry[]; truncated: boolean };

export interface DiffQuery {
  path: string;
  from: string | null;
  context: number;
  ignoreWhitespace: boolean;
  range?: string | undefined;
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function baseOf(engine: QuestService, questId: string, repoId: string | null): string {
  if (repoId === null) return AUTO_BASE;
  return engine.config.repoRuntimeOf(questId).config.workspace.base;
}

export async function workdirOf(engine: QuestService, questId: string): Promise<Workdir | null> {
  const q = engine.store.quests.get(questId);
  if (!q) throw new HttpError(404, "not found");
  if (q.workdir === null || !(await isDirectory(q.workdir))) return null;
  return { questId, dir: q.workdir, base: baseOf(engine, questId, q.repo_id), vcs: await isGitWorkdir(q.workdir) };
}

export async function safePath(dir: string, path: string): Promise<{ rel: string; abs: string }> {
  try {
    return await resolveInside(dir, path);
  } catch (error) {
    if (error instanceof UnsafePathError) throw new HttpError(400, error.message);
    throw error;
  }
}

export async function safeFile(dir: string, path: string): Promise<string> {
  const { rel } = await safePath(dir, path);
  try {
    return requireFile(rel, path);
  } catch (error) {
    if (error instanceof UnsafePathError) throw new HttpError(400, error.message);
    throw error;
  }
}

export async function gitWorkdir(engine: QuestService, questId: string): Promise<Workdir & { cmp: Comparison }> {
  const w = await workdirOf(engine, questId);
  if (w === null) throw new HttpError(404, "workdir unavailable");
  if (!w.vcs) throw new HttpError(400, "workdir is not a git checkout");
  return { ...w, cmp: await comparisonOf(w.dir, w.base) };
}

export async function readSource(
  engine: QuestService,
  questId: string,
  range?: string,
): Promise<(Workdir & { readOnly: boolean; cmp: Comparison | null }) | null> {
  const live = await workdirOf(engine, questId);
  let w = live === null ? null : { ...live, readOnly: false, cmp: live.vcs ? await comparisonOf(live.dir, live.base) : null };
  if (w === null) {
    const q = engine.store.quests.must(questId);
    if (!q.repo_id || !q.ref) return null;
    const rt = engine.config.repoRuntimeOf(questId);
    const cmp = await branchComparison(rt.path, rt.config.workspace.base, q.ref);
    if (!cmp) return null;
    w = { questId, dir: rt.path, base: rt.config.workspace.base, vcs: true, readOnly: true, cmp };
  }
  if (range) {
    if (!w.vcs) throw new HttpError(400, "step ranges require a repository");
    const item = workdirRange(engine, questId, range);
    const [before, after] = await Promise.all([resolveRevision(w.dir, item.before), resolveRevision(w.dir, item.after)]);
    if (!before || !after) throw new HttpError(410, "step revisions no longer exist");
    w = { ...w, readOnly: true, cmp: { base: before, mergeBase: before, head: after } };
  }
  return w;
}

export async function workdirChanges(engine: QuestService, questId: string, range?: string): Promise<ChangesView> {
  const w = await readSource(engine, questId, range);
  if (w === null) return { available: false };
  if (!w.cmp) return { available: true, vcs: false, readOnly: false };
  const changes = w.readOnly
    ? await revisionChanges(w.dir, w.cmp, WORKDIR_LIMITS.files)
    : await listChanges(w.dir, w.cmp, WORKDIR_LIMITS.files);
  return { available: true, vcs: true, readOnly: w.readOnly, ...changes };
}

export async function workdirTree(engine: QuestService, questId: string, path: string): Promise<TreeView> {
  const w = await workdirOf(engine, questId);
  if (w === null) return { available: false };
  const { rel, abs } = await safePath(w.dir, path);
  if (!(await isDirectory(abs))) throw new HttpError(404, "not a directory");
  const listed = await listEntries(w.dir, rel, { vcs: w.vcs, limit: WORKDIR_LIMITS.entries });
  return { available: true, vcs: w.vcs, path: rel, ...listed };
}

export async function workdirDiff(engine: QuestService, questId: string, q: DiffQuery): Promise<FilePatch> {
  const w = await readSource(engine, questId, q.range);
  if (!w) throw new HttpError(404, "diff unavailable");
  if (!w.cmp) throw new HttpError(400, "workdir is not a git checkout");
  const rel = await safeFile(w.dir, q.path);
  const from = q.from === null ? null : await safeFile(w.dir, q.from);
  const opts = {
    mergeBase: w.cmp.mergeBase,
    context: q.context,
    ignoreWhitespace: q.ignoreWhitespace,
    maxLines: WORKDIR_LIMITS.diffLines,
  };
  if (w.readOnly && w.cmp.head) return revisionPatch(w.dir, rel, from, { ...opts, head: w.cmp.head });
  return readPatch(w.dir, rel, from, opts);
}

function revisionOf(cmp: Comparison, rev: ContentRev): string | null {
  switch (rev) {
    case "work":
      return null;
    case "head":
      return cmp.head;
    case "base":
      return cmp.mergeBase;
  }
}

export async function workdirFile(
  engine: QuestService,
  questId: string,
  path: string,
  options: { rev: ContentRev; range?: string | undefined },
): Promise<FileContent> {
  const { rev } = options;
  const w = await readSource(engine, questId, options.range);
  if (w === null) throw new HttpError(404, "workdir unavailable");
  const rel = await safeFile(w.dir, path);
  if (rev === "work" && !w.readOnly) return readContent(w.dir, rel, { rev, revision: null, maxBytes: WORKDIR_LIMITS.bytes });
  if (!w.vcs) throw new HttpError(400, "workdir is not a git checkout");
  const cmp = w.cmp;
  if (!cmp) throw new HttpError(404, "revision unavailable");
  return readContent(w.dir, rel, {
    rev: rev === "work" ? "head" : rev,
    revision: rev === "work" ? cmp.head : revisionOf(cmp, rev),
    maxBytes: WORKDIR_LIMITS.bytes,
  });
}
