import { createEnv } from "./env.js";
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtinModules } from "@arise/builtins";
import { makeFakePorts } from "@arise/core";
import { QuestService } from "./quest-service.js";
import { ModuleHost } from "./module-host.js";
import { setup } from "./test-support.js";

const REPO_PIPELINE = ["id: needs-repo", "steps:", "  - { id: save, uses: repo.commit }"].join("\n");

test("a quest without a repo runs in a scratch directory that is removed when it ends", async () => {
  const s = setup({}, undefined, {
    "pipelines/chat.yaml": "id: chat\nsteps:\n  - { id: talk, uses: agent, with: { agent: worker, prompt: hi } }\n",
  });
  const id = await s.engine.commands.start(null, "talk to me", { pipeline: "chat" });
  await s.engine.config.base.dispatcher.idle();
  const q = s.engine.store.quests.must(id);
  expect(q).toMatchObject({ repo_id: null, completed: 1, ref: null });
  expect(s.fake.scratch.created).toEqual([`${s.home}/workspaces/${id}`]);
  expect(s.fake.scratch.removed).toEqual(s.fake.scratch.created);
  expect(existsSync(`${s.home}/workspaces/${id}`)).toBe(false);
  expect(s.engine.queries.view(q)).toMatchObject({ repoId: null, branch: null, worktree: `${s.home}/workspaces/${id}` });
  expect(s.fake.calls).not.toContain("ws:create");
  expect(s.fake.calls).not.toContain("ws:commit");
});

test("workspace.keep leaves the scratch directory in place", async () => {
  const s = setup({}, undefined, {
    "pipelines/chat.yaml": "id: chat\nsteps:\n  - { id: talk, uses: agent, with: { agent: worker, prompt: hi } }\n",
    "config.yaml": "configVersion: 1\nroutes:\n  - pipeline: simple\nworkspace:\n  keep: true\n",
  });
  const id = await s.engine.commands.start(null, "talk to me", { pipeline: "chat" });
  await s.engine.config.base.dispatcher.idle();
  expect(s.fake.scratch.removed).toEqual([]);
  expect(existsSync(`${s.home}/workspaces/${id}`)).toBe(true);
});

test("a pipeline that needs git refuses to start without a repo and works with one", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-needs-repo-"));
  const home = join(dir, "home");
  mkdirSync(join(home, "agents"), { recursive: true });
  mkdirSync(join(home, "pipelines"), { recursive: true });
  writeFileSync(join(home, "agents", "worker.yaml"), "id: worker\nmodel: test/work\n");
  writeFileSync(join(home, "pipelines", "needs-repo.yaml"), REPO_PIPELINE);
  writeFileSync(join(home, "pipelines", "plain.yaml"), "id: plain\nsteps:\n  - { id: a, uses: script, with: { shell: ok } }\n");
  const repoDir = join(dir, "proj");
  mkdirSync(repoDir, { recursive: true });
  const fake = makeFakePorts();
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: fake.ports,
    env: createEnv(process.env),
    runtimes: () => fake.runtimeRegistry,
    channels: [fake.channel],
    stopFile: join(dir, "STOP"),
    home,
    modules: new ModuleHost({ builtins: builtinModules().filter((b) => b.def.id === "repo"), env: () => undefined }),
  });
  const rt = engine.config.registerRepo(repoDir);
  await expect(engine.commands.start(null, "save", { pipeline: "needs-repo" })).rejects.toThrow("needs a repository");
  expect(engine.config.resolveRepo(undefined, "needs-repo")?.id).toBe(rt.id);
  expect(engine.config.resolveRepo(undefined, "plain")).toBeUndefined();
  const id = await engine.commands.start(rt.id, "save", { pipeline: "needs-repo" });
  await rt.dispatcher.idle();
  expect(engine.store.quests.must(id)).toMatchObject({ repo_id: rt.id, completed: 1 });
  expect(engine.store.labels.all(id)).toEqual({ repo: "proj" });
  expect(fake.calls).toContain("ws:commit");
  const bare = await engine.commands.start(null, "plain", { pipeline: "plain" });
  await engine.config.base.dispatcher.idle();
  expect(engine.store.quests.must(bare)).toMatchObject({ repo_id: null, completed: 1 });
  engine.close();
});

test("repo-less quests carry their labels and stopping one cleans up its directory", async () => {
  const s = setup({ shellResults: [true] }, undefined, {
    "pipelines/chat.yaml":
      "id: chat\nsteps:\n  - { id: talk, uses: agent, with: { agent: worker, prompt: hi } }\n  - { id: gate, uses: approval, needs: [talk] }\n",
  });
  const id = await s.engine.commands.start(null, "talk", { pipeline: "chat", labels: { team: "support" } });
  await s.engine.config.base.dispatcher.idle();
  expect(s.engine.store.labels.all(id)).toEqual({ team: "support" });
  expect(s.fake.scratch.removed).toEqual([]);
  await s.engine.commands.stop(id);
  expect(s.fake.scratch.removed).toEqual([`${s.home}/workspaces/${id}`]);
});

test("the http api and quest list handle quests without a repo", async () => {
  const s = setup({}, undefined, {
    "pipelines/chat.yaml": "id: chat\nsteps:\n  - { id: talk, uses: agent, with: { agent: worker, prompt: hi } }\n",
  });
  const res = await s.app.request("/api/requests", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello", source: "http", pipeline: "chat", labels: { team: "x" } }),
  });
  expect(res.status).toBe(201);
  const { id } = (await res.json()) as { id: string };
  await s.engine.config.base.dispatcher.idle();
  const list = s.engine.queries.list();
  expect(list.find((q) => q.id === id)).toMatchObject({ repoId: null, status: "done" });
  expect(s.engine.store.labels.all(id)).toEqual({ team: "x" });
  const detail = (await (await s.app.request(`/api/quests/${id}`)).json()) as { repoId: string | null; steps: unknown[] };
  expect(detail.repoId).toBeNull();
  expect(detail.steps).toHaveLength(1);
});

test("a halted script is visible in quest detail, list and summaries", async () => {
  const { app, engine } = setup({ script: () => ({ stdout: '{"outcome":"halt","detail":"Verification incomplete"}' }) }, undefined, {
    "pipelines/verify.yaml":
      "id: verify\nsteps:\n  - { id: check, uses: script, with: { run: check.sh } }\n  - { id: next, uses: script, needs: [check], with: { run: check.sh } }\n",
    "scripts/check.sh": "#!/bin/sh\n",
  });
  try {
    const id = await engine.commands.start(null, "verify", { pipeline: "verify" });
    await engine.config.base.dispatcher.idle();
    const detail = await (await app.request(`/api/quests/${id}`)).json();
    expect(detail).toMatchObject({
      activity: "idle",
      progress: [
        { id: "check", status: "halted" },
        { id: "next", status: "pending" },
      ],
    });
    const display = { id, status: "halted", lane: "needs_you" };
    expect(detail).toMatchObject(display);
    expect(await (await app.request("/api/quests")).json()).toEqual([expect.objectContaining(display)]);
    expect(await (await app.request("/api/quest-summaries")).json()).toMatchObject({ items: [display] });

    await engine.commands.stop(id);
    const stopped = { id, status: "terminated", lane: "terminated" };
    expect(await (await app.request(`/api/quests/${id}`)).json()).toMatchObject(stopped);
    expect(await (await app.request("/api/quest-summaries")).json()).toMatchObject({ items: [stopped] });
  } finally {
    engine.close();
  }
});
