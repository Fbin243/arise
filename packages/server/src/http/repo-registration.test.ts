import { expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGitRepo } from "@arise/builtins";
import { setup } from "../app/test-support.js";

it.each(["missing-checkout", "home/config.yaml/checkout"])("rejects missing repository path %s before registration", async (relative) => {
  const { app, dir, engine, rt } = setup();
  try {
    const path = join(dir, relative);
    const stored = engine.store.repos.all();
    const listed = await (await app.request("/api/repos")).json();
    const notifications: string[] = [];
    engine.onRepoAdded((added) => {
      notifications.push(added);
    });
    expect(stored).toMatchObject([{ id: rt.id }]);
    const response = await app.request("/api/repos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path }),
    });
    expect({
      status: response.status,
      body: await response.json(),
      listed: await (await app.request("/api/repos")).json(),
      stored: engine.store.repos.all(),
      notifications,
    }).toEqual({ status: 400, body: { error: `Repository path does not exist: ${path}` }, listed, stored, notifications: [] });
  } finally {
    engine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("uses the API error handler for other repository path lookup failures", async () => {
  const { app, dir, engine } = setup();
  try {
    const path = join(dir, "loop");
    symlinkSync("loop", path);
    const response = await app.request("/api/repos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path }),
    });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: expect.stringContaining("ELOOP") });
  } finally {
    engine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("opens a real worktree for a quest targeting a repository registered through the API", async () => {
  const root = mkdtempSync(join(tmpdir(), "arise-http-git-"));
  const adapter = createGitRepo(join(root, "worktrees"));
  const { app, dir, engine } = setup({}, undefined, {}, { repo: adapter });
  const path = join(root, "checkout");
  const headers = { "content-type": "application/json" };
  try {
    execFileSync("git", ["init", "-b", "main", path]);
    writeFileSync(join(path, "fixture.txt"), "initial contents\n");
    execFileSync("git", ["add", "fixture.txt"], { cwd: path });
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "--no-gpg-sign", "-m", "init"], {
      cwd: path,
    });
    const registration = await app.request("/api/repos", { method: "POST", headers, body: JSON.stringify({ path }) });
    expect(registration.status).toBe(200);
    const repo = (await registration.json()) as { id: string; name: string };
    expect(repo).toEqual({ id: expect.any(String), name: "checkout" });
    const request = await app.request("/api/requests", {
      method: "POST",
      headers,
      body: JSON.stringify({ repo: repo.id, text: "work on the checkout", source: "http" }),
    });
    expect(request.status).toBe(201);
    const { id } = (await request.json()) as { id: string };
    await engine.config.repoByRef(repo.id).dispatcher.idle();
    const quest = engine.store.quests.must(id);
    expect(quest.repo_id).toBe(repo.id);
    if (quest.workdir === null) throw new Error(`No worktree for quest ${id}`);
    expect(await adapter.workdirs(path)).toEqual([{ dir: quest.workdir, ref: quest.ref, head: await adapter.headSha(path) }]);
    expect(readFileSync(join(quest.workdir, "fixture.txt"), "utf8")).toBe("initial contents\n");
  } finally {
    engine.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});
