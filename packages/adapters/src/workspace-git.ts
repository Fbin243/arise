import { execa } from "execa";
import { mkdir, realpath } from "node:fs/promises";
import { basename, join, sep } from "node:path";
import type { ChangedFile, WorkspacePort, WorktreeEntry } from "@arise/core";

async function git(cwd: string, args: string[], reject = true) {
  return execa("git", args, { cwd, reject });
}

async function baseRef(dir: string, base: string): Promise<string> {
  const r = await git(dir, ["rev-parse", "--verify", "--quiet", `origin/${base}`], false);
  return r.exitCode === 0 ? `origin/${base}` : base;
}

async function dirty(dir: string): Promise<boolean> {
  const status = await git(dir, ["status", "--porcelain"], false);
  return status.stdout.trim() !== "";
}

function parseWorktrees(output: string): WorktreeEntry[] {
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

export function createGitWorkspace(root: string): WorkspacePort & { baseOf: Map<string, string> } {
  const baseOf = new Map<string, string>();
  return {
    baseOf,
    async list(repoPath) {
      const own = join(root, basename(repoPath));
      const real = await realpath(own).catch(() => own);
      const out = await git(repoPath, ["worktree", "list", "--porcelain"]);
      return parseWorktrees(out.stdout).flatMap((entry) => {
        if (!entry.dir.startsWith(`${real}${sep}`)) return [];
        return [{ ...entry, dir: join(own, entry.dir.slice(real.length + 1)) }];
      });
    },
    isDirty: dirty,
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
      if (await dirty(dir)) return { removed: false, reason: "worktree has uncommitted changes" };
      const common = (await git(dir, ["rev-parse", "--git-common-dir"])).stdout.trim();
      const r = await execa("git", ["worktree", "remove", dir], { cwd: join(dir, common, ".."), reject: false });
      return r.exitCode === 0 ? { removed: true } : { removed: false, reason: r.stderr };
    },
  };
}
