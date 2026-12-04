import { execa } from "execa";
import { mkdir, realpath } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import { baseRef, resolveBase } from "./base.js";
import { ensureEvidenceDir, git, isDirty } from "./exec.js";
import { dirNameOf } from "./naming.js";

export interface WorktreeEntry {
  dir: string;
  branch: string | null;
  head: string;
}

export function parseWorktrees(output: string): WorktreeEntry[] {
  return output
    .split("\n\n")
    .map((block) => block.split("\n"))
    .flatMap((lines) => {
      const dir = lines.find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
      if (dir === undefined) return [];
      const head = lines.find((l) => l.startsWith("HEAD "))?.slice("HEAD ".length) ?? "";
      const ref = lines.find((l) => l.startsWith("branch "))?.slice("branch ".length);
      return [{ dir, branch: ref === undefined ? null : ref.replace(/^refs\/heads\//, ""), head }];
    });
}

export async function listManaged(root: string, repoPath: string): Promise<WorktreeEntry[]> {
  const own = join(root, basename(repoPath));
  let real = own;
  try {
    real = await realpath(own);
  } catch (error) {
    void error;
  }
  const out = await git(repoPath, ["worktree", "list", "--porcelain"]);
  return parseWorktrees(out.stdout).flatMap((entry) => {
    if (!entry.dir.startsWith(`${real}${sep}`)) return [];
    return [{ ...entry, dir: join(own, entry.dir.slice(real.length + 1)) }];
  });
}

export async function createWorktree(
  root: string,
  input: { repoPath: string; branch: string; base: string },
): Promise<{ dir: string; base: string }> {
  const base = await resolveBase(input.repoPath, input.base);
  const dir = join(root, basename(input.repoPath), dirNameOf(input.branch));
  await mkdir(join(root, basename(input.repoPath)), { recursive: true });
  await git(input.repoPath, ["fetch", "origin", base], false);
  const ref = await baseRef(input.repoPath, base);
  await git(input.repoPath, ["worktree", "add", "-B", input.branch, dir, ref]);
  await ensureEvidenceDir(dir);
  return { dir, base };
}

export async function removeWorktree(dir: string): Promise<{ removed: boolean; reason?: string }> {
  if (await isDirty(dir)) return { removed: false, reason: "worktree has uncommitted changes" };
  await ensureEvidenceDir(dir);
  const common = (await git(dir, ["rev-parse", "--git-common-dir"])).stdout.trim();
  const r = await execa("git", ["worktree", "remove", dir], { cwd: resolve(dir, common, ".."), reject: false });
  return r.exitCode === 0 ? { removed: true } : { removed: false, reason: r.stderr };
}
