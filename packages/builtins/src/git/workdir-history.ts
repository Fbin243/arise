import { git } from "./exec.js";
import { ManagedOutputLimitError, runManagedCommand } from "@arise/sdk";
import { parsePatch } from "./patch-parse.js";
import { baseRef } from "./base.js";
import { EMPTY_TREE, type Comparison, parseNameStatus, parseNumstat, SCOPE, untrackedPaths } from "./workdir-changes.js";
import type { PatchOptions } from "./workdir-read.js";
import type { FilePatch, WorkdirChanges } from "./workdir-types.js";

export class PatchLimitError extends Error {}

export async function resolveRevision(dir: string, ref: string): Promise<string | null> {
  const result = await git(dir, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`], false);
  return result.exitCode === 0 ? result.stdout.trim() : null;
}

export async function branchComparison(dir: string, base: string, ref: string): Promise<Comparison | null> {
  const head = await resolveRevision(dir, `refs/heads/${ref}`);
  if (!head) return null;
  const name = await baseRef(dir, base);
  const result = await git(dir, ["merge-base", name, head], false);
  return { base: name, mergeBase: result.exitCode === 0 ? result.stdout.trim() : head, head };
}

export async function revisionChanges(dir: string, cmp: Comparison, limit: number): Promise<WorkdirChanges> {
  const args = [cmp.mergeBase, cmp.head ?? EMPTY_TREE, ...SCOPE];
  const [names, counts] = await Promise.all([
    git(dir, ["diff", "--name-status", "-z", "-M", ...args]),
    git(dir, ["diff", "--numstat", "-z", "-M", ...args]),
  ]);
  const entries = parseNameStatus(names.stdout);
  const stats = parseNumstat(counts.stdout);
  const files = entries.slice(0, limit).map((entry) => ({
    ...entry,
    state: "saved" as const,
    ...(stats.get(entry.path) ?? { added: 0, deleted: 0, binary: false }),
  }));
  return { ...cmp, files, truncated: entries.length > limit };
}

export async function revisionPatch(
  dir: string,
  path: string,
  from: string | null,
  opts: PatchOptions & { head: string },
): Promise<FilePatch> {
  const text = await exportPatch(dir, { ...opts, paths: [path, ...(from === null ? [] : [from])] });
  const parsed = parsePatch(text, opts.maxLines);
  return { path, from, binary: parsed.binary, truncated: parsed.truncated, hunks: parsed.hunks.map((h) => h.hunk) };
}

async function patchCommand(dir: string, args: string[]): Promise<string> {
  const result = await runManagedCommand(["git", ...args], {
    cwd: dir,
    reject: false,
    stripFinalNewline: false,
    maxOutputBytes: 1_000_000,
    timeoutMs: 5000,
  }).catch((error: unknown) => {
    if (error instanceof ManagedOutputLimitError) throw new PatchLimitError("patch exceeds download limit");
    throw error;
  });
  if (result.exitCode !== 0 && result.exitCode !== 1) throw new Error(result.stderr || "unable to export patch");
  return result.stdout;
}

export async function exportPatch(dir: string, opts: PatchOptions & { head?: string; paths?: string[] }): Promise<string> {
  const text = await patchCommand(dir, [
    ...(opts.paths ? ["--literal-pathspecs"] : []),
    "diff",
    "--binary",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "-M",
    `-U${opts.context}`,
    ...(opts.ignoreWhitespace ? ["-w"] : []),
    opts.mergeBase,
    ...(opts.head ? [opts.head] : []),
    ...(opts.paths ? ["--", ...opts.paths] : SCOPE),
  ]);
  if (opts.head) return text;
  const untracked = (await untrackedPaths(dir)).filter((path) => !opts.paths || opts.paths.includes(path));
  if (untracked.length > 5000) throw new PatchLimitError("too many untracked files to export");
  let combined = text;
  let bytes = Buffer.byteLength(text);
  const deadline = Date.now() + 10_000;
  for (const path of untracked) {
    if (Date.now() > deadline) throw new PatchLimitError("patch exceeds export time budget");
    const addition = await patchCommand(dir, ["diff", "--no-index", "--binary", "--no-ext-diff", "--no-textconv", "--", "/dev/null", path]);
    bytes += Buffer.byteLength(addition);
    if (bytes > 1_000_000) throw new PatchLimitError("patch exceeds download limit");
    combined += addition;
  }
  return combined;
}
