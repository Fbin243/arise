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
} from "@arise/builtins";
import { stat } from "node:fs/promises";
import type { QuestService } from "./quest-service.js";
import { HttpError } from "./registry-store.js";

export const WORKDIR_LIMITS = { files: 5000, entries: 5000, diffLines: 20_000, bytes: 1_000_000 };

export interface Workdir {
  questId: string;
  dir: string;
  base: string;
  vcs: boolean;
}

export type ChangesView = { available: false } | { available: true; vcs: false } | ({ available: true; vcs: true } & WorkdirChanges);

export type TreeView = { available: false } | { available: true; vcs: boolean; path: string; entries: TreeEntry[]; truncated: boolean };

export interface DiffQuery {
  path: string;
  from: string | null;
  context: number;
  ignoreWhitespace: boolean;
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

export async function workdirChanges(engine: QuestService, questId: string): Promise<ChangesView> {
  const w = await workdirOf(engine, questId);
  if (w === null) return { available: false };
  if (!w.vcs) return { available: true, vcs: false };
  const changes = await listChanges(w.dir, await comparisonOf(w.dir, w.base), WORKDIR_LIMITS.files);
  return { available: true, vcs: true, ...changes };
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
  const w = await gitWorkdir(engine, questId);
  const rel = await safeFile(w.dir, q.path);
  const from = q.from === null ? null : await safeFile(w.dir, q.from);
  return readPatch(w.dir, rel, from, {
    mergeBase: w.cmp.mergeBase,
    context: q.context,
    ignoreWhitespace: q.ignoreWhitespace,
    maxLines: WORKDIR_LIMITS.diffLines,
  });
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

export async function workdirFile(engine: QuestService, questId: string, path: string, rev: ContentRev): Promise<FileContent> {
  const w = await workdirOf(engine, questId);
  if (w === null) throw new HttpError(404, "workdir unavailable");
  const rel = await safeFile(w.dir, path);
  if (rev === "work") return readContent(w.dir, rel, { rev, revision: null, maxBytes: WORKDIR_LIMITS.bytes });
  if (!w.vcs) throw new HttpError(400, "workdir is not a git checkout");
  const cmp = await comparisonOf(w.dir, w.base);
  return readContent(w.dir, rel, { rev, revision: revisionOf(cmp, rev), maxBytes: WORKDIR_LIMITS.bytes });
}
