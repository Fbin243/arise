import { runManagedCommand } from "@arise/sdk";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { git } from "./exec.js";
import { selectedPatch } from "./patch-parse.js";
import { type PatchOptions, rawPatch } from "./workdir-read.js";

export interface RestorePath {
  path: string;
  from: string | null;
}

async function existsAt(dir: string, revision: string | null, path: string): Promise<boolean> {
  if (revision === null) return false;
  return (await git(dir, ["cat-file", "-e", `${revision}:${path}`], false)).exitCode === 0;
}

export async function splitByPresence(
  dir: string,
  revision: string | null,
  paths: string[],
): Promise<{ present: string[]; absent: string[] }> {
  const flags = await Promise.all(paths.map((p) => existsAt(dir, revision, p)));
  return { present: paths.filter((_, i) => flags[i]), absent: paths.filter((_, i) => !flags[i]) };
}

export async function removePaths(dir: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  await git(dir, ["rm", "--cached", "-q", "-r", "--ignore-unmatch", "--", ...paths]);
  await Promise.all(paths.map((p) => rm(join(dir, p), { force: true, recursive: true })));
}

export function affectedPaths(items: RestorePath[]): string[] {
  const all = items.flatMap((i) => (i.from === null ? [i.path] : [i.path, i.from]));
  return [...new Set(all)];
}

export async function restoreFiles(dir: string, revision: string | null, items: RestorePath[]): Promise<string[]> {
  const paths = affectedPaths(items);
  const { present, absent } = await splitByPresence(dir, revision, paths);
  if (present.length > 0 && revision !== null)
    await git(dir, ["restore", `--source=${revision}`, "--staged", "--worktree", "--", ...present]);
  await removePaths(dir, absent);
  return paths;
}

export type HunkRevert =
  | { ok: true }
  | { ok: false; reason: "stale"; missing: string[] }
  | { ok: false; reason: "conflict"; message: string };

export async function revertHunks(dir: string, file: RestorePath, ids: string[], opts: PatchOptions): Promise<HunkRevert> {
  const rel = file.path;
  const parsed = await rawPatch(dir, rel, file.from, { ...opts, ignoreWhitespace: false, maxLines: Number.POSITIVE_INFINITY });
  const wanted = new Set(ids);
  const chosen = parsed.hunks.filter((h) => wanted.has(h.hunk.id));
  const found = new Set(chosen.map((h) => h.hunk.id));
  const missing = ids.filter((id) => !found.has(id));
  if (parsed.binary || missing.length > 0) return { ok: false, reason: "stale", missing };
  const patch = selectedPatch(parsed, rel, chosen);
  const applied = await runManagedCommand(["git", "apply", "-R", "--whitespace=nowarn", "-"], { cwd: dir, input: patch, reject: false });
  if (applied.exitCode !== 0) return { ok: false, reason: "conflict", message: applied.stderr.trim() };
  return { ok: true };
}
