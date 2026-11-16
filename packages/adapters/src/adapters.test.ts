import { describe, expect, it } from "vitest";
import { execa } from "execa";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGitWorkspace } from "./workspace-git.js";
import { createShellVerifier } from "./verify-shell.js";
import { parseRemote } from "./vcs-github.js";
import { composeNotifiers, formatMessage } from "./notifier.js";
import { parseTelegramCommand } from "./telegram.js";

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

describe("shell verifier", () => {
  it("stops at the first failure and summarizes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-v-"));
    const v = createShellVerifier({ summarize: async (t) => `S:${t.includes("boom")}` });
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
    const r = await createShellVerifier().run(dir, [{ name: "a", run: "true", serial: false }]);
    expect(r).toMatchObject({ ok: true });
  });
});

describe("misc", () => {
  it("parses github remotes", () => {
    expect(parseRemote("git@github.com:Fbin243/arise.git")).toEqual({ owner: "Fbin243", repo: "arise" });
    expect(parseRemote("https://github.com/Fbin243/arise")).toEqual({ owner: "Fbin243", repo: "arise" });
    expect(() => parseRemote("https://gitlab.com/a/b")).toThrow();
  });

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

describe("parseTelegramCommand", () => {
  it("parses quest flags", () => {
    expect(parseTelegramCommand("/quest --grill --repo foo add a thing")).toEqual({
      kind: "quest",
      prompt: "add a thing",
      repo: "foo",
      planMode: "grill",
    });
  });
  it("ignores plain text and strips bot suffix", () => {
    expect(parseTelegramCommand("hello")).toBeUndefined();
    expect(parseTelegramCommand("/status@arise_tele_bot")).toEqual({ kind: "status" });
  });
  it("parses id commands and stop all", () => {
    expect(parseTelegramCommand("/approve abc123")).toEqual({ kind: "act", action: "approve", id: "abc123" });
    expect(parseTelegramCommand("/stop")).toEqual({ kind: "stopAll" });
    expect(parseTelegramCommand("/answer abc 1B; 2A")).toEqual({ kind: "say", verb: "answer", id: "abc", text: "1B; 2A" });
    expect(parseTelegramCommand("/answer abc")).toEqual({ kind: "invalid", usage: "/answer <id> <text>" });
  });
});
