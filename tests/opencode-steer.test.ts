import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFakePorts } from "@arise/core";
import { QuestService, createEnv } from "@arise/server";
import { connectService } from "../packages/adapters/src/opencode-client.js";
import { fakeHost } from "../packages/adapters/src/runtime-opencode/runtime-fixture.js";
import { createOpenCodeRuntime } from "../packages/adapters/src/runtime-opencode/runtime.js";
import { OwnedServer } from "../packages/adapters/src/runtime-opencode/server.js";

async function fakeService(root: string) {
  const client = fakeHost();
  const registered = new Set<string>();
  const evicted: string[] = [];
  const warnings: string[] = [];
  const reloads: string[][] = [];
  const beforeReload = { run: () => {} };
  Object.assign(client.debug.location, {
    list: async () => [...registered].map((directory) => ({ directory })),
    evict: async ({ location }: { location: { directory: string } }) => {
      registered.delete(location.directory);
      evicted.push(location.directory);
    },
  });
  Object.assign(client.location, {
    reload: async () => {
      reloads.push([...registered]);
      beforeReload.run();
      for (const directory of registered) {
        if (!existsSync(directory)) throw new Error(`FileSystem.DirectoryNotFoundError: Directory not found: ${directory}`);
      }
    },
  });
  Object.assign(client.agent, { list: async () => ({ data: [{ id: "arise-worker" }, { id: "arise-updated-worker" }] }) });
  Object.assign(client.skill, { list: async () => ({ data: [] }) });
  const host = await connectService(
    { root, env: {}, lookup: () => undefined, warn: (warning) => warnings.push(warning), accountWorker: true },
    { startServer: async (options) => new OwnedServer(options, 0), makeClient: () => client },
  );
  delete host.prepareProvider;
  return { host, registered, evicted, warnings, reloads, beforeReload };
}

function questService(root: string, worktree: string, runtime: Awaited<ReturnType<typeof createOpenCodeRuntime>>) {
  const home = join(root, "home");
  mkdirSync(join(home, "agents"), { recursive: true });
  mkdirSync(join(home, "pipelines"), { recursive: true });
  writeFileSync(join(home, "agents", "worker.yaml"), "id: worker\nmodel: test/model\n");
  writeFileSync(
    join(home, "pipelines", "chat.yaml"),
    "id: chat\nsteps:\n  - { id: talk, uses: agent, with: { agent: worker, prompt: hi } }\n",
  );
  const fake = makeFakePorts({ worktreeDir: worktree });
  return new QuestService({
    dbPath: ":memory:",
    ports: fake.ports,
    env: createEnv(process.env),
    runtimes: () => fake.runtimeRegistry.register(runtime),
    channels: [fake.channel],
    stopFile: join(root, "STOP"),
    home,
  });
}

function recordTurns(fake: Awaited<ReturnType<typeof fakeService>>, worktree: string) {
  const creates: string[] = [];
  const prompts: { sessionID: string; text: string }[] = [];
  const ready = Promise.withResolvers<void>();
  const interrupted = Promise.withResolvers<void>();
  Object.assign(fake.host.sessions, {
    create: async ({ location }: { location: { directory: string } }) => {
      creates.push(location.directory);
      fake.registered.add(location.directory);
      return { id: location.directory === worktree ? "repo-session" : "scratch-session" };
    },
    prompt: async (input: { sessionID: string; text: string }) => {
      prompts.push(input);
      if (input.sessionID === "repo-session") ready.resolve();
      return { id: "prompt-current" };
    },
    wait: ({ sessionID }: { sessionID: string }) => (sessionID === "repo-session" ? interrupted.promise : Promise.resolve()),
    interrupt: async () => interrupted.resolve(),
  });
  return { creates, prompts, ready: ready.promise, release: interrupted.resolve };
}

test("steering reloads the shared OpenCode server after scratch cleanup and reuses the repository session", async () => {
  const root = mkdtempSync(join(tmpdir(), "arise-steer-location-"));
  const worktree = join(root, "worktree");
  mkdirSync(worktree);
  const fake = await fakeService(join(root, "runtime"));
  const turns = recordTurns(fake, worktree);
  const runtime = await createOpenCodeRuntime({ host: fake.host });
  const start = runtime.start.bind(runtime);
  runtime.start = (request) => start(request.sessionId === undefined ? request : { ...request, agent: "updated-worker" });
  const engine = questService(root, worktree, runtime);
  const repo = engine.addRepo(worktree);
  try {
    const scratch = await engine.commands.start(null, "scratch task", { pipeline: "chat" });
    await engine.config.base.dispatcher.idle();
    const deleted = join(root, "home", "workspaces", scratch);
    expect(engine.queries.view(engine.store.quests.must(scratch)).status).toBe("done");
    expect(existsSync(deleted)).toBe(false);
    expect(fake.registered).toEqual(new Set([deleted]));

    const quest = await engine.commands.start(repo.id, "repository task", { pipeline: "chat" });
    await Promise.race([turns.ready, repo.dispatcher.idle()]);
    expect(turns.prompts.map(({ sessionID }) => sessionID)).toEqual(["scratch-session", "repo-session"]);
    await engine.commands.message(quest, "use the updated profile");
    await repo.dispatcher.idle();
    expect(engine.queries.view(engine.store.quests.must(quest))).toMatchObject({ status: "done", worktree });
    expect(engine.store.steps.list(quest).map(({ status }) => status)).toEqual(["success"]);
    expect(engine.store.questEvents.list(quest).map(({ kind }) => kind)).not.toContain("quest.blocked");
    expect(turns.prompts.at(-1)).toEqual({ sessionID: "repo-session", text: expect.stringContaining("use the updated profile") });
    expect(turns.prompts).toHaveLength(3);
    expect(turns.creates).toEqual([deleted, worktree]);
    expect(fake.reloads).toEqual([[], [worktree]]);
    expect(fake.evicted).toEqual([deleted]);
    expect(fake.registered).toEqual(new Set([worktree]));
    expect(fake.warnings).toEqual([expect.stringContaining(deleted)]);
  } finally {
    turns.release();
    await repo.dispatcher.idle();
    engine.close();
    await runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
});

async function withFakeService(run: (fake: Awaited<ReturnType<typeof fakeService>>, root: string) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), "arise-reload-location-"));
  try {
    const fake = await fakeService(join(root, "runtime"));
    try {
      await run(fake, root);
    } finally {
      await fake.host.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("retries reload once when a fresh scan evicts a directory deleted during the first reload", async () => {
  await withFakeService(async (fake, root) => {
    const directory = join(root, "scratch");
    mkdirSync(directory);
    fake.registered.add(directory);
    fake.beforeReload.run = () => {
      if (fake.reloads.length === 1) rmdirSync(directory);
    };
    await fake.host.apply?.();
    expect(fake.reloads).toEqual([[directory], []]);
    expect(fake.evicted).toEqual([directory]);
    expect(fake.warnings).toEqual([expect.stringContaining(directory)]);
  });
});

test("does not retry a second reload failure even if another directory disappears", async () => {
  await withFakeService(async (fake, root) => {
    const first = join(root, "first");
    const second = join(root, "second");
    mkdirSync(first);
    mkdirSync(second);
    fake.registered.add(first).add(second);
    fake.beforeReload.run = () => rmdirSync(fake.reloads.length === 1 ? first : second);
    await expect(fake.host.apply?.()).rejects.toThrow(`Directory not found: ${second}`);
    expect(fake.reloads).toEqual([[first, second], [second]]);
    expect(fake.evicted).toEqual([first]);
  });
});

test("propagates an unrelated reload error without retrying", async () => {
  await withFakeService(async (fake, root) => {
    const directory = join(root, "scratch");
    mkdirSync(directory);
    fake.registered.add(directory);
    const error = new Error("Unexpected reload failure");
    fake.beforeReload.run = () => {
      rmdirSync(directory);
      throw error;
    };
    await expect(fake.host.apply?.()).rejects.toBe(error);
    expect(fake.reloads).toEqual([[directory]]);
    expect(fake.evicted).toEqual([]);
    expect(fake.warnings).toEqual([]);
  });
});

test("propagates a missing-directory reload error when the fresh scan has nothing to evict", async () => {
  await withFakeService(async (fake, root) => {
    fake.registered.add(root);
    const error = new Error("FileSystem.DirectoryNotFoundError: Directory not found: unregistered");
    fake.beforeReload.run = () => {
      throw error;
    };
    await expect(fake.host.apply?.()).rejects.toBe(error);
    expect(fake.reloads).toEqual([[root]]);
    expect(fake.evicted).toEqual([]);
  });
});

test("propagates unexpected filesystem errors without evicting the location", async () => {
  await withFakeService(async (fake, root) => {
    const directory = join(root, "loop");
    symlinkSync(directory, directory);
    fake.registered.add(directory);
    await expect(fake.host.apply?.()).rejects.toMatchObject({ code: "ELOOP" });
    expect(fake.reloads).toEqual([]);
    expect(fake.evicted).toEqual([]);
    expect(fake.warnings).toEqual([]);
  });
});
