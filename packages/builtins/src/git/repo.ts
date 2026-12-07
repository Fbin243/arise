import { baseRef, resolveBase } from "./base.js";
import { EVIDENCE_DIR } from "../evidence.js";
import { git, isDirty } from "./exec.js";
import { autoCommit, readGuard } from "./links.js";
import { refFor, varsOf } from "./naming.js";
import type { GitRepo } from "./types.js";
import { createWorktree, listManaged, removeWorktree } from "./worktree.js";

const IDENTITY = ["-c", "user.name=arise", "-c", "user.email=arise@localhost"];
const CONFLICT = { ok: false, reason: "rebase conflict" };
const DIFF_LIMIT = 200_000;

async function commitAll(dir: string, message: string): Promise<boolean> {
  await git(dir, ["add", "-A", "--", "."]);
  await git(dir, ["reset", "-q", "--", EVIDENCE_DIR]);
  const staged = await git(dir, ["diff", "--cached", "--quiet"], false);
  if (staged.exitCode === 0) return false;
  const name = (await git(dir, ["config", "--get", "user.name"], false)).stdout.trim();
  const email = (await git(dir, ["config", "--get", "user.email"], false)).stdout.trim();
  const identity = name !== "" && email !== "" ? [] : IDENTITY;
  await git(dir, [...identity, "commit", "-m", message]);
  return true;
}

async function rebase(dir: string, requested: string): Promise<boolean> {
  const base = await resolveBase(dir, requested);
  await git(dir, ["fetch", "origin", base], false);
  const ref = await baseRef(dir, base);
  const r = await git(dir, [...IDENTITY, "rebase", ref], false);
  if (r.exitCode === 0) return true;
  await git(dir, ["rebase", "--abort"], false);
  return false;
}

export function createGitRepo(root: string): GitRepo {
  const baseOf = new Map<string, string>();
  return {
    async open(input) {
      const ref = refFor(input.questId, input.slug);
      const made = await createWorktree(root, { repoPath: input.repoPath, branch: ref, base: input.base });
      baseOf.set(made.dir, made.base);
      return { dir: made.dir, ref };
    },
    save: commitAll,
    async diff(dir, base) {
      const ref = await baseRef(dir, base);
      return (await git(dir, ["diff", `${ref}...HEAD`])).stdout.slice(0, DIFF_LIMIT);
    },
    async update(input) {
      return (await rebase(input.dir, input.base)) ? { ok: true } : CONFLICT;
    },
    async publish(input) {
      if (!(await rebase(input.dir, input.base))) return CONFLICT;
      const base = baseOf.get(input.dir);
      if (input.ref === base || input.ref === "main" || input.ref === "master") throw new Error("refusing to push to a base branch");
      await git(input.dir, ["push", "--force-with-lease", "-u", "origin", input.ref]);
      return { ok: true };
    },
    async headSha(dir) {
      return (await git(dir, ["rev-parse", "HEAD"])).stdout.trim();
    },
    async ahead(dir, base) {
      const ref = await baseRef(dir, base);
      return Number((await git(dir, ["rev-list", "--count", `${ref}..HEAD`])).stdout.trim());
    },
    release: removeWorktree,
    workdirs: (repoPath) =>
      listManaged(root, repoPath).then((entries) => entries.map((e) => ({ dir: e.dir, ref: e.branch, head: e.head }))),
    dirty: isDirty,
    vars: varsOf,
    links: [readGuard(), autoCommit(commitAll)],
  };
}
