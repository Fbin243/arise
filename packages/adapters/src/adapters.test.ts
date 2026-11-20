import { describe, expect, it } from "bun:test";
import { execa } from "execa";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGitWorkspace } from "./workspace-git.js";
import { createShellRunner } from "./shell-runner.js";
import { formatMessage } from "@arise/sdk/plugin";
import { composeNotifiers } from "./notifier.js";
import { createActivityState, shorten, toActivity, type ActivityEvent } from "./activity-map.js";

async function initRepo() {
  const root = mkdtempSync(join(tmpdir(), "arise-ad-"));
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

describe("git workspace", () => {
  it("creates a worktree, commits, diffs, pushes, and refuses base pushes", async () => {
    const { root, repo } = await initRepo();
    const ws = createGitWorkspace(join(root, "wt"));
    const dir = await ws.create(repo, "arise/abc", "main");
    writeFileSync(join(dir, "b.txt"), "two\n");
    expect(await ws.commitAll(dir, "add b")).toBe(true);
    expect(await ws.commitAll(dir, "nothing")).toBe(false);
    const stat = await ws.diffStat(dir, "main");
    expect(stat).toEqual([{ path: "b.txt", additions: 1, deletions: 0 }]);
    expect(await ws.diffText(dir, "main")).toContain("+two");
    await ws.push(dir, "arise/abc");
    await expect(ws.push(dir, "main")).rejects.toThrow("refusing");
    expect((await ws.rebase(dir, "main")).ok).toBe(true);
    expect((await ws.headSha(dir)).length).toBe(40);
  });

  it("resolves the base branch from origin/HEAD when it is auto", async () => {
    const { root, repo } = await initRepo();
    await execa("git", ["remote", "set-head", "origin", "main"], { cwd: repo });
    await execa("git", ["branch", "-m", "main", "trunk"], { cwd: repo });
    await execa("git", ["push", "origin", "trunk"], { cwd: repo });
    await execa("git", ["--git-dir", join(root, "origin.git"), "symbolic-ref", "HEAD", "refs/heads/trunk"]);
    await execa("git", ["fetch", "origin"], { cwd: repo });
    await execa("git", ["remote", "set-head", "origin", "--auto"], { cwd: repo });
    const ws = createGitWorkspace(join(root, "wt"));
    const dir = await ws.create(repo, "arise/auto", "auto");
    expect(await ws.commitsAhead(dir, "auto")).toBe(0);
    writeFileSync(join(dir, "d.txt"), "four\n");
    await ws.commitAll(dir, "add d");
    expect(await ws.commitsAhead(dir, "auto")).toBe(1);
    expect((await ws.diffStat(dir, "auto")).map((f) => f.path)).toEqual(["d.txt"]);
    await expect(ws.push(dir, "trunk")).rejects.toThrow("refusing");
  });

  it("commits as the configured git identity and falls back to arise", async () => {
    const { root, repo } = await initRepo();
    const ws = createGitWorkspace(join(root, "wt"));
    const dir = await ws.create(repo, "arise/who", "main");
    await execa("git", ["config", "user.name", "Dev One"], { cwd: repo });
    await execa("git", ["config", "user.email", "dev@example.test"], { cwd: repo });
    writeFileSync(join(dir, "w.txt"), "w\n");
    await ws.commitAll(dir, "as dev");
    expect((await execa("git", ["log", "-1", "--format=%an <%ae>"], { cwd: dir })).stdout).toBe("Dev One <dev@example.test>");
  });

  it("counts commits ahead of base", async () => {
    const { root, repo } = await initRepo();
    const ws = createGitWorkspace(join(root, "wt"));
    const dir = await ws.create(repo, "arise/ahead", "main");
    expect(await ws.commitsAhead(dir, "main")).toBe(0);
    writeFileSync(join(dir, "c.txt"), "three\n");
    await ws.commitAll(dir, "add c");
    expect(await ws.commitsAhead(dir, "main")).toBe(1);
  });

  it("refuses to remove dirty worktrees", async () => {
    const { root, repo } = await initRepo();
    const ws = createGitWorkspace(join(root, "wt"));
    const dir = await ws.create(repo, "arise/dirty", "main");
    writeFileSync(join(dir, "x.txt"), "x");
    const r = await ws.remove(dir);
    expect(r.removed).toBe(false);
  });

  it("reports rebase conflicts and aborts cleanly", async () => {
    const { root, repo } = await initRepo();
    const ws = createGitWorkspace(join(root, "wt"));
    const dir = await ws.create(repo, "arise/conf", "main");
    writeFileSync(join(dir, "a.txt"), "branch\n");
    await ws.commitAll(dir, "branch change");
    writeFileSync(join(repo, "a.txt"), "main\n");
    await execa("git", ["add", "-A"], { cwd: repo });
    await execa("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", "main change"], { cwd: repo });
    await execa("git", ["push", "origin", "main"], { cwd: repo });
    const r = await ws.rebase(dir, "main");
    expect(r).toEqual({ ok: false, conflict: true });
    const status = await execa("git", ["status", "--porcelain"], { cwd: dir });
    expect(status.stdout).toBe("");
  });
});

describe("git workspace worktree listing", () => {
  it("lists only worktrees under the managed root with plain branch names", async () => {
    const { root, repo } = await initRepo();
    const ws = createGitWorkspace(join(root, "wt"));
    const a = await ws.create(repo, "arise/one", "main");
    const b = await ws.create(repo, "arise/two", "main");
    const outside = join(root, "elsewhere");
    await execa("git", ["worktree", "add", "-b", "other", outside], { cwd: repo });
    const list = await ws.list(repo);
    expect(list.map((w) => w.dir).sort()).toEqual([a, b].sort());
    expect(list.find((w) => w.dir === a)).toMatchObject({ branch: "arise/one" });
    expect(list.find((w) => w.dir === b)?.head).toHaveLength(40);
  });

  it("returns an empty list when no managed worktree exists", async () => {
    const { root, repo } = await initRepo();
    expect(await createGitWorkspace(join(root, "wt")).list(repo)).toEqual([]);
  });

  it("reports detached worktrees with a null branch", async () => {
    const { root, repo } = await initRepo();
    const ws = createGitWorkspace(join(root, "wt"));
    const dir = await ws.create(repo, "arise/det", "main");
    await execa("git", ["checkout", "--detach"], { cwd: dir });
    expect((await ws.list(repo)).find((w) => w.dir === dir)?.branch).toBeNull();
  });

  it("detects dirty worktrees", async () => {
    const { root, repo } = await initRepo();
    const ws = createGitWorkspace(join(root, "wt"));
    const clean = await ws.create(repo, "arise/clean", "main");
    const dirty = await ws.create(repo, "arise/dirty2", "main");
    writeFileSync(join(dirty, "x.txt"), "x");
    expect(await ws.isDirty(clean)).toBe(false);
    expect(await ws.isDirty(dirty)).toBe(true);
  });
});

describe("shell runner", () => {
  it("stops at the first failure and summarizes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-v-"));
    const v = createShellRunner({ summarize: async (t) => `S:${t.includes("boom")}` });
    const r = await v.run(dir, [
      { name: "ok", run: "echo fine", serial: false },
      { name: "bad", run: "echo boom; exit 3", serial: true },
      { name: "never", run: "echo never", serial: false },
    ]);
    expect(r.ok).toBe(false);
    expect(r.results.map((x) => x.name)).toEqual(["ok", "bad"]);
    expect(r.summary).toBe("S:true");
  });

  it("passes when everything passes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-v-"));
    const r = await createShellRunner().run(dir, [{ name: "a", run: "true", serial: false }]);
    expect(r).toMatchObject({ ok: true });
  });
});

describe("misc", () => {
  it("localizes and composes notifications", async () => {
    const seen: string[] = [];
    const n = composeNotifiers({ notify: async (e) => void seen.push(e.text) }, { notify: async () => Promise.reject(new Error("x")) });
    await n.notify({ questId: "12345678abcd", kind: "cleared", text: "t" });
    expect(seen).toEqual(["t"]);
    expect(formatMessage({ questId: "12345678abcd", kind: "cleared", text: "t" }, "vi")).toContain("[12345678]");
    expect(formatMessage({ questId: "12345678abcd", kind: "needs_human", text: "t" }, "vi")).toContain("Cần bạn");
    expect(formatMessage({ questId: "12345678abcd", kind: "needs_human", text: "t" }, "en")).toContain("Needs you");
  });
});

describe("activity mapping", () => {
  const sessionID = "ses_1";
  const created = 1000;

  it("shortens and collapses whitespace", () => {
    expect(shorten("  a \n b\t c ")).toBe("a b c");
    const long = shorten("x".repeat(500));
    expect(long).toHaveLength(160);
    expect(long.endsWith("…")).toBe(true);
    expect(shorten("abcdef", 4)).toBe("abc…");
  });

  it("labels tool results by tool name and clears the name", () => {
    const state = createActivityState();
    toActivity({ type: "session.tool.input.started", created, data: { id: "t1", name: "bash" } }, state);
    expect(state.toolNames.get("t1")).toBe("bash");
    const called = toActivity(
      { type: "session.tool.called", created, data: { sessionID, id: "t1", input: { command: "ls  -la" } } },
      state,
    );
    expect(called).toEqual({ sessionID, kind: "tool", text: "bash ls -la", ts: created });
    const ok = toActivity(
      {
        type: "session.tool.success",
        created,
        data: { sessionID, id: "t1", content: [{ type: "text", text: "line1\nline2" }, { type: "file" }] },
      },
      state,
    );
    expect(ok).toEqual({ sessionID, kind: "result", text: "bash ✓ line1 line2", ts: created });
    expect(state.toolNames.has("t1")).toBe(false);
  });

  it("maps tool success without text and unknown tools", () => {
    const state = createActivityState();
    const ok = toActivity({ type: "session.tool.success", created, data: { sessionID, id: "x", content: [{ type: "file" }] } }, state);
    expect(ok).toMatchObject({ kind: "result", text: "tool ✓" });
  });

  it("maps tool failures", () => {
    const state = createActivityState();
    toActivity({ type: "session.tool.input.started", created, data: { id: "t2", name: "edit" } }, state);
    const bad = toActivity(
      { type: "session.tool.failed", created, data: { sessionID, id: "t2", error: { message: "no such file" } } },
      state,
    );
    expect(bad).toEqual({ sessionID, kind: "error", text: "edit ✗ no such file", ts: created });
    expect(state.toolNames.has("t2")).toBe(false);
  });

  it("maps reasoning, text and failures", () => {
    const state = createActivityState();
    const events: ActivityEvent[] = [
      { type: "session.reasoning.ended", created, data: { sessionID, text: `think ${"y".repeat(400)}` } },
      { type: "session.text.ended", created, data: { sessionID, text: "done" } },
      { type: "session.step.failed", created, data: { sessionID, error: { message: "boom" } } },
      { type: "session.execution.failed", created, data: { sessionID, error: { message: "fatal" } } },
    ];
    const out = events.map((e) => toActivity(e, state));
    expect(out[0]?.kind).toBe("reasoning");
    expect(out[0]?.text).toHaveLength(160);
    expect(out[1]).toMatchObject({ kind: "text", text: "done" });
    expect(out[2]).toMatchObject({ kind: "error", text: "boom" });
    expect(out[3]).toMatchObject({ kind: "error", text: "fatal" });
  });

  it("schedules retries in seconds", () => {
    const state = createActivityState();
    const r = toActivity(
      { type: "session.retry.scheduled", created, data: { sessionID, at: created + 4400, error: { message: "rate limited" } } },
      state,
    );
    expect(r).toMatchObject({ kind: "error", text: "retry in 4s: rate limited" });
  });

  it("emits steps only after the first and resets per execution", () => {
    const state = createActivityState();
    const step = (): ReturnType<typeof toActivity> => toActivity({ type: "session.step.started", created, data: { sessionID } }, state);
    expect(step()).toBeNull();
    expect(step()).toMatchObject({ kind: "step", text: "step 2" });
    expect(step()).toMatchObject({ kind: "step", text: "step 3" });
    expect(toActivity({ type: "session.execution.started", created, data: { sessionID } }, state)).toBeNull();
    expect(step()).toBeNull();
  });
});
