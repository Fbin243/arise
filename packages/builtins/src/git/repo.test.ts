import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { execa } from "execa";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGitRepo } from "./repo.js";

const QUEST = "0123456789abcdef";
let home: string;
const originalHome = process.env["ARISE_HOME"];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "arise-repo-home-"));
  process.env["ARISE_HOME"] = home;
});

afterEach(() => {
  if (originalHome === undefined) delete process.env["ARISE_HOME"];
  else process.env["ARISE_HOME"] = originalHome;
  rmSync(home, { recursive: true, force: true });
});

async function initRepo() {
  const root = mkdtempSync(join(tmpdir(), "arise-git-"));
  const bare = join(root, "origin.git");
  const repo = join(root, "proj");
  await execa("git", ["init", "--bare", "-b", "main", bare]);
  await execa("git", ["init", "-b", "main", repo]);
  await execa("git", ["remote", "add", "origin", bare], { cwd: repo });
  writeFileSync(join(repo, "a.txt"), "one\n");
  await execa("git", ["add", "-A"], { cwd: repo });
  await execa("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", "init"], { cwd: repo });
  await execa("git", ["push", "-u", "origin", "main"], { cwd: repo });
  return { root, repo };
}

function open(git: ReturnType<typeof createGitRepo>, repo: string, slug: string | null = null, base = "main") {
  return git.open({ questId: QUEST, slug, repoPath: repo, base });
}

describe("git repo", () => {
  it("names the working line after the quest and opens it as a worktree", async () => {
    const { root, repo } = await initRepo();
    const git = createGitRepo(join(root, "wt"));
    expect((await open(git, repo)).ref).toBe("arise/01234567");
    const named = createGitRepo(join(root, "wt2"));
    expect((await open(named, repo, "fix-api")).ref).toBe("arise/fix-api-01234567");
    expect(git.vars("arise/x")).toEqual({ "quest.branch": "arise/x" });
    expect(git.vars(null)).toEqual({});
  });

  it("commits, diffs, publishes, and refuses base pushes", async () => {
    const { root, repo } = await initRepo();
    const git = createGitRepo(join(root, "wt"));
    const { dir, ref } = await open(git, repo);
    writeFileSync(join(dir, "b.txt"), "two\n");
    expect(await git.save(dir, "add b")).toBe(true);
    expect(await git.save(dir, "nothing")).toBe(false);
    expect(await git.diff(dir, "main")).toContain("+two");
    expect(await git.publish({ dir, ref, base: "main" })).toEqual({ ok: true });
    await expect(git.publish({ dir, ref: "main", base: "main" })).rejects.toThrow("refusing");
    expect((await git.update({ dir, base: "main" })).ok).toBe(true);
    expect((await git.headSha(dir)).length).toBe(40);
  });

  it("commits when the project ignores the evidence directory and never stages evidence", async () => {
    const { root, repo } = await initRepo();
    writeFileSync(join(repo, ".gitignore"), ".arise-evidence\n");
    await execa("git", ["add", "-A"], { cwd: repo });
    await execa("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", "ignore"], { cwd: repo });
    await execa("git", ["push", "origin", "main"], { cwd: repo });
    const git = createGitRepo(join(root, "wt"));
    const { dir } = await open(git, repo);
    writeFileSync(join(dir, ".arise-evidence", "shot.txt"), "evidence\n");
    writeFileSync(join(dir, "c.txt"), "three\n");
    expect(await git.save(dir, "add c")).toBe(true);
    rmSync(join(dir, ".arise-evidence", ".gitignore"));
    writeFileSync(join(dir, ".gitignore"), "");
    writeFileSync(join(dir, "e.txt"), "five\n");
    expect(await git.save(dir, "add e")).toBe(true);
    const files = (await execa("git", ["log", "--name-only", "--format=", "-2"], { cwd: dir })).stdout;
    expect(files).toContain("c.txt");
    expect(files).toContain("e.txt");
    expect(files).not.toContain(".arise-evidence");
  });

  it("resolves the base branch from origin/HEAD when it is auto", async () => {
    const { root, repo } = await initRepo();
    await execa("git", ["remote", "set-head", "origin", "main"], { cwd: repo });
    await execa("git", ["branch", "-m", "main", "trunk"], { cwd: repo });
    await execa("git", ["push", "origin", "trunk"], { cwd: repo });
    await execa("git", ["--git-dir", join(root, "origin.git"), "symbolic-ref", "HEAD", "refs/heads/trunk"]);
    await execa("git", ["fetch", "origin"], { cwd: repo });
    await execa("git", ["remote", "set-head", "origin", "--auto"], { cwd: repo });
    const git = createGitRepo(join(root, "wt"));
    const { dir, ref } = await open(git, repo, null, "auto");
    expect(await git.ahead(dir, "auto")).toBe(0);
    writeFileSync(join(dir, "d.txt"), "four\n");
    await git.save(dir, "add d");
    expect(await git.ahead(dir, "auto")).toBe(1);
    await expect(git.publish({ dir, ref: "trunk", base: "auto" })).rejects.toThrow("refusing");
    expect(ref).toBe("arise/01234567");
  });

  it("commits as the configured git identity and falls back to arise", async () => {
    const { root, repo } = await initRepo();
    const git = createGitRepo(join(root, "wt"));
    const { dir } = await open(git, repo);
    await execa("git", ["config", "user.name", "Dev One"], { cwd: repo });
    await execa("git", ["config", "user.email", "dev@example.test"], { cwd: repo });
    writeFileSync(join(dir, "w.txt"), "w\n");
    await git.save(dir, "as dev");
    expect((await execa("git", ["log", "-1", "--format=%an <%ae>"], { cwd: dir })).stdout).toBe("Dev One <dev@example.test>");
  });

  it("refuses to release dirty worktrees and releases clean ones", async () => {
    const { root, repo } = await initRepo();
    const git = createGitRepo(join(root, "wt"));
    const { dir } = await open(git, repo);
    writeFileSync(join(dir, "x.txt"), "x");
    expect((await git.release(dir)).removed).toBe(false);
    await git.save(dir, "x");
    expect((await git.release(dir)).removed).toBe(true);
  });

  it("keeps the evidence folder out of commits, dirtiness and release", async () => {
    const { root, repo } = await initRepo();
    const git = createGitRepo(join(root, "wt"));
    const { dir } = await open(git, repo);
    expect(existsSync(join(dir, ".arise-evidence", ".gitignore"))).toBe(true);
    rmSync(join(dir, ".arise-evidence", ".gitignore"));
    writeFileSync(join(dir, ".arise-evidence", "evidence.md"), "ran tests\n");
    expect(await git.dirty(dir)).toBe(false);
    expect(await git.save(dir, "nothing")).toBe(false);
    writeFileSync(join(dir, "c.txt"), "c\n");
    expect(await git.save(dir, "add c")).toBe(true);
    const files = (await execa("git", ["show", "--name-only", "--format=", "HEAD"], { cwd: dir })).stdout;
    expect(files).toBe("c.txt");
    expect((await git.release(dir)).removed).toBe(true);
  });

  it("reports rebase conflicts and aborts cleanly", async () => {
    const { root, repo } = await initRepo();
    const git = createGitRepo(join(root, "wt"));
    const { dir, ref } = await open(git, repo);
    writeFileSync(join(dir, "a.txt"), "branch\n");
    await git.save(dir, "branch change");
    writeFileSync(join(repo, "a.txt"), "main\n");
    await execa("git", ["add", "-A"], { cwd: repo });
    await execa("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", "main change"], { cwd: repo });
    await execa("git", ["push", "origin", "main"], { cwd: repo });
    expect(await git.publish({ dir, ref, base: "main" })).toEqual({ ok: false, reason: "rebase conflict" });
    expect(await git.dirty(dir)).toBe(false);
  });
});

describe("git repo working directory listing", () => {
  it("lists only worktrees under the managed root with plain branch names", async () => {
    const { root, repo } = await initRepo();
    const git = createGitRepo(join(root, "wt"));
    const a = (await open(git, repo)).dir;
    const second = await git.open({ questId: "fedcba9876543210", slug: null, repoPath: repo, base: "main" });
    const outside = join(root, "elsewhere");
    await execa("git", ["worktree", "add", "-b", "other", outside], { cwd: repo });
    const list = await git.workdirs(repo);
    expect(list.map((w) => w.dir).sort()).toEqual([a, second.dir].sort());
    expect(list.find((w) => w.dir === a)).toMatchObject({ ref: "arise/01234567" });
    expect(list.find((w) => w.dir === second.dir)?.head).toHaveLength(40);
  });

  it("returns an empty list when no managed worktree exists", async () => {
    const { root, repo } = await initRepo();
    expect(await createGitRepo(join(root, "wt")).workdirs(repo)).toEqual([]);
  });

  it("reports detached worktrees with a null ref and detects dirty ones", async () => {
    const { root, repo } = await initRepo();
    const git = createGitRepo(join(root, "wt"));
    const { dir } = await open(git, repo);
    expect(await git.dirty(dir)).toBe(false);
    writeFileSync(join(dir, "x.txt"), "x");
    expect(await git.dirty(dir)).toBe(true);
    await git.save(dir, "x");
    await execa("git", ["checkout", "--detach"], { cwd: dir });
    expect((await git.workdirs(repo)).find((w) => w.dir === dir)?.ref).toBeNull();
  });
});
