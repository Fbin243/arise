import { execa } from "execa";
import { mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import type { ChangedFile, WorkspacePort } from "@arise/core";

async function git(cwd: string, args: string[], reject = true) {
  return execa("git", args, { cwd, reject });
}

async function baseRef(dir: string, base: string): Promise<string> {
  const r = await git(dir, ["rev-parse", "--verify", "--quiet", `origin/${base}`], false);
  return r.exitCode === 0 ? `origin/${base}` : base;
}

export function createGitWorkspace(root: string): WorkspacePort & { baseOf: Map<string, string> } {
  const baseOf = new Map<string, string>();
  return {
    baseOf,
    async create(repoPath, branch, base) {
      const dir = join(root, basename(repoPath), branch.replace(/[^a-zA-Z0-9._-]+/g, "_"));
      await mkdir(join(root, basename(repoPath)), { recursive: true });
      await git(repoPath, ["fetch", "origin", base], false);
      const ref = await baseRef(repoPath, base);
      await git(repoPath, ["worktree", "add", "-B", branch, dir, ref]);
      baseOf.set(dir, base);
      return dir;
    },
    async commitAll(dir, message) {
      await git(dir, ["add", "-A"]);
      const staged = await git(dir, ["diff", "--cached", "--quiet"], false);
      if (staged.exitCode === 0) return false;
      await git(dir, ["-c", "user.name=arise", "-c", "user.email=arise@localhost", "commit", "-m", message]);
      return true;
    },
    async diffStat(dir, base): Promise<ChangedFile[]> {
      const ref = await baseRef(dir, base);
      const r = await git(dir, ["diff", "--numstat", `${ref}...HEAD`]);
      return r.stdout
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          const [a, d, ...p] = l.split("\t");
          return { path: p.join("\t"), additions: a === "-" ? 0 : Number(a), deletions: d === "-" ? 0 : Number(d) };
        });
    },
    async diffText(dir, base) {
      const ref = await baseRef(dir, base);
      const r = await git(dir, ["diff", `${ref}...HEAD`]);
      return r.stdout.slice(0, 200_000);
    },
    async rebase(dir, base) {
      await git(dir, ["fetch", "origin", base], false);
      const ref = await baseRef(dir, base);
      const r = await git(dir, ["-c", "user.name=arise", "-c", "user.email=arise@localhost", "rebase", ref], false);
      if (r.exitCode === 0) return { ok: true, conflict: false };
      await git(dir, ["rebase", "--abort"], false);
      return { ok: false, conflict: true };
    },
    async push(dir, branch) {
      const base = baseOf.get(dir);
      if (branch === base || branch === "main" || branch === "master") throw new Error("refusing to push to a base branch");
      await git(dir, ["push", "--force-with-lease", "-u", "origin", branch]);
    },
    async headSha(dir) {
      return (await git(dir, ["rev-parse", "HEAD"])).stdout.trim();
    },
    async commitsAhead(dir, base) {
      const ref = await baseRef(dir, base);
      const r = await git(dir, ["rev-list", "--count", `${ref}..HEAD`]);
      return Number(r.stdout.trim());
    },
    async remove(dir) {
      const status = await git(dir, ["status", "--porcelain"], false);
      if (status.stdout.trim()) return { removed: false, reason: "worktree has uncommitted changes" };
      const common = (await git(dir, ["rev-parse", "--git-common-dir"])).stdout.trim();
      const r = await execa("git", ["worktree", "remove", dir], { cwd: join(dir, common, ".."), reject: false });
      return r.exitCode === 0 ? { removed: true } : { removed: false, reason: r.stderr };
    },
  };
}
