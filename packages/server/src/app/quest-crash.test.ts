import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFakePorts } from "@arise/core";
import { scenarioApi } from "../http/app.js";
import { createEnv } from "./env.js";
import { QuestService } from "./quest-service.js";
import { pump } from "./automation-support.js";

const PIPELINE = [
  "id: build",
  "steps:",
  "  - id: build",
  "    resume: true",
  "    uses: agent",
  "    with:",
  "      prompt: build",
  "      agent: worker",
  "  - id: check",
  "    needs:",
  "      - build",
  "    uses: channel.send",
  "    with:",
  "      message: done",
].join("\n");

for (const boundary of ["after-enqueue", "before-apply", "after-apply"] as const) {
  test(`SIGKILL ${boundary} preserves a scoped wait and resolves it exactly once after restart`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-wait-kill-"));
    const home = join(dir, "home");
    const dbPath = join(dir, "arise.db");
    const marker = join(dir, "ready");
    mkdirSync(join(home, "pipelines"), { recursive: true });
    writeFileSync(join(home, "config.yaml"), "configVersion: 1\n");
    writeFileSync(
      join(home, "pipelines", "bound.yaml"),
      "steps:\n  - id: w\n    uses: wait\n    with:\n      triggers:\n        - when: custom.finished\n          match: { ok: true }\n          then: { uses: wait.resolve, with: { outcome: success } }\n  - { id: done, uses: facts.set, needs: [w], with: { values: { done: true } } }\n",
    );
    const childSrc = join(dir, "child.ts");
    writeFileSync(
      childSrc,
      `
import { writeFileSync } from "node:fs";
import { makeFakePorts, JOB_WAIT_RESOLVE, finishWaitResolution } from ${JSON.stringify(join(import.meta.dir, "../../../core/src/index.ts"))};
import { QuestService } from ${JSON.stringify(join(import.meta.dir, "quest-service.ts"))};
import { createEnv } from ${JSON.stringify(join(import.meta.dir, "env.ts"))};
const fake = makeFakePorts();
const engine = new QuestService({ dbPath: ${JSON.stringify(dbPath)}, home: ${JSON.stringify(home)}, stopFile: ${JSON.stringify(join(dir, "STOP"))}, ports: fake.ports, env: createEnv({}), runtimes: () => fake.runtimeRegistry });
setInterval(() => {}, 10000);
const id = engine.life.createQuest(null, "wait", "bound");
await engine.config.base.pipeline.run(id);
const binding = engine.store.waits.forStep(id, "w");
const ready = () => writeFileSync(${JSON.stringify(marker)}, JSON.stringify({ id, binding }));
if (${JSON.stringify(boundary)} === "before-enqueue") { engine.store.afterTx = undefined; engine.bus.afterEmit = undefined; }
if (${JSON.stringify(boundary)}.endsWith("apply")) engine.worker.handle(JOB_WAIT_RESOLVE, async () => {
  if (${JSON.stringify(boundary)} === "after-apply") await finishWaitResolution(engine.config.base.pipeline.engineDeps, engine.config.base.pipeline.definition(id), binding.token);
  ready();
  await new Promise(() => {});
});
engine.bus.emit("custom.finished", { ok: true }, { key: "finish-once" });
if (${JSON.stringify(boundary)}.endsWith("apply")) await engine.worker.tick();
else ready();
await new Promise(() => {});
`,
    );
    const errLog = join(dir, "child.err");
    const child = Bun.spawn([process.execPath, childSrc], { stdout: "ignore", stderr: Bun.file(errLog) });
    let saved: { id: string; binding: { token: string; cursor: number } } | undefined;
    try {
      const deadline = performance.now() + 30_000;
      while (performance.now() < deadline) {
        try {
          saved = JSON.parse(readFileSync(marker, "utf8"));
          break;
        } catch {
          if (child.exitCode !== null || child.signalCode !== null) break;
          await Bun.sleep(20);
        }
      }
      if (saved === undefined) throw new Error(`child never reached ${boundary}: ${readFileSync(errLog, "utf8")}`);
    } finally {
      child.kill("SIGKILL");
      await child.exited;
    }
    const fake = makeFakePorts();
    const engine = new QuestService({
      dbPath,
      home,
      stopFile: join(dir, "STOP"),
      ports: fake.ports,
      env: createEnv({}),
      runtimes: () => fake.runtimeRegistry,
    });
    if (boundary !== "after-apply") {
      expect(engine.store.waits.forStep(saved.id, "w")?.token).toBe(saved.binding.token);
      expect(engine.store.waits.forStep(saved.id, "w")?.cursor).toBe(saved.binding.cursor);
    }
    await engine.recover();
    await engine.worker.tick(Date.now() + 60_000);
    await pump(engine);
    await engine.config.base.dispatcher.idle();
    expect(engine.store.quests.must(saved.id).completed).toBe(1);
    expect(engine.store.outputs.field(saved.id, "w", "payload")).toEqual({ ok: true });
    expect(engine.store.transitions.list(saved.id).filter((row) => row.stepId === "w" && row.event === "outcome:success")).toHaveLength(1);
    expect(engine.store.waits.forStep(saved.id, "w")).toBeUndefined();
    engine.close();
  }, 60_000);
}

test("SIGKILL mid-run still completes the quest on a restarted engine", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-engine-kill-"));
  const home = join(dir, "home");
  const repo = join(dir, "proj");
  const dbPath = join(dir, "arise.db");
  const marker = join(dir, "running");
  mkdirSync(join(home, "agents"), { recursive: true });
  mkdirSync(join(home, "pipelines"), { recursive: true });
  mkdirSync(repo, { recursive: true });
  writeFileSync(join(home, "agents", "worker.yaml"), "id: worker\nmodel: test/work\npermissions:\n  workspace: write\n");
  writeFileSync(join(home, "pipelines", "build.yaml"), PIPELINE);
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\n");
  const childSrc = join(import.meta.dir, ".engine-crash-child.ts");
  writeFileSync(
    childSrc,
    `import { writeFileSync } from "node:fs";
import { makeFakePorts } from "@arise/core";
import { QuestService } from ${JSON.stringify(join(import.meta.dir, "./quest-service.ts"))};
import { createEnv } from ${JSON.stringify(join(import.meta.dir, "./env.ts"))};
const fake = makeFakePorts();
fake.agent.runAgent = async (a) => {
  a.onSession?.("sess-1");
  await new Promise(() => undefined);
};
const engine = new QuestService({
  dbPath: ${JSON.stringify(dbPath)},
  ports: fake.ports,
  channels: [fake.channel],
  stopFile: ${JSON.stringify(join(dir, "STOP"))},
  home: ${JSON.stringify(home)},
  env: createEnv({}),
  runtimes: () => fake.runtimeRegistry,
});
const rt = engine.config.registerRepo(${JSON.stringify(repo)});
const id = await engine.commands.start(rt.name, "interrupted", { pipeline: "build" });
engine.store.quests.patch(id, { session_id: "sess-1" });
engine.store.stepState.setMark(id, "@quest", "guidance", "keep going");
for (let i = 0; i < 200; i++) {
  if (engine.life.machine.state(id, "build") === "running") break;
  await Bun.sleep(10);
}
writeFileSync(${JSON.stringify(marker)}, id);
await new Promise(() => undefined);
`,
  );
  const errLog = join(dir, "child.err");
  const child = Bun.spawn([process.execPath, childSrc], {
    cwd: join(import.meta.dir, "../.."),
    stdout: "ignore",
    stderr: Bun.file(errLog),
  });
  const started = Date.now();
  let questId = "";
  while (Date.now() - started < 60_000) {
    try {
      questId = readFileSync(marker, "utf8").trim();
      if (questId !== "" && questId !== "starting") break;
    } catch {
      await Bun.sleep(20);
    }
  }
  if (questId.length === 0) {
    let err = "";
    try {
      err = readFileSync(errLog, "utf8");
    } catch {
      err = "no stderr";
    }
    throw new Error(`child did not start: ${err.slice(0, 2000)}`);
  }
  expect(questId.startsWith("error:")).toBe(false);
  child.kill("SIGKILL");
  await child.exited;
  await Bun.sleep(100);
  const fake = makeFakePorts({ fallback: { worker: "worker done" } });
  const engine = new QuestService({
    dbPath,
    ports: fake.ports,
    channels: [fake.channel],
    stopFile: join(dir, "STOP"),
    home,
    env: createEnv({}),
    runtimes: () => fake.runtimeRegistry,
  });
  engine.config.loadRepos();
  expect(engine.store.stepState.mark(questId, "@quest", "guidance")).toBe("keep going");
  await engine.recover();
  engine.automation.startTimers();
  for (let i = 0; i < 50; i++) {
    engine.outbox.drain();
    await engine.worker.tick();
    await engine.config.runtimeOf(questId).dispatcher.idle();
    await engine.worker.idle();
    if (engine.store.quests.must(questId).completed === 1) break;
    await Bun.sleep(20);
  }
  expect(engine.store.quests.must(questId).completed).toBe(1);
  expect(engine.store.steps.list(questId).find((s) => s.step_id === "check")?.status).toBe("success");
  engine.close();
  try {
    unlinkSync(childSrc);
  } catch {
    undefined;
  }
}, 30_000);

function spawnScriptQuest(dir: string) {
  const childSrc = join(dir, "child.ts");
  writeFileSync(
    childSrc,
    `import { renameSync, writeFileSync } from "node:fs";
import { makeFakePorts } from ${JSON.stringify(join(import.meta.dir, "../../../core/src/index.ts"))};
import { scenarioApi } from ${JSON.stringify(join(import.meta.dir, "../http/app.ts"))};
import { QuestService } from ${JSON.stringify(join(import.meta.dir, "quest-service.ts"))};
import { createEnv } from ${JSON.stringify(join(import.meta.dir, "env.ts"))};
const dir = ${JSON.stringify(dir)};
const fake = makeFakePorts();
const entered = Promise.withResolvers();
fake.ports.script.run = () => {
  entered.resolve();
  return new Promise(() => {});
};
const engine = new QuestService({
  dbPath: dir + "/arise.db", home: dir + "/home", stopFile: dir + "/STOP",
  ports: fake.ports, env: createEnv({}), runtimes: () => fake.runtimeRegistry,
});
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: scenarioApi(engine, dir) });
const id = await engine.commands.start(null, "run a script", { pipeline: "script-only" });
await entered.promise;
writeFileSync(dir + "/starting", JSON.stringify({ id, url: server.url.href, token: engine.env("ARISE_API_TOKEN") }));
renameSync(dir + "/starting", dir + "/ready");
`,
  );
  return Bun.spawn([process.execPath, childSrc], { stdout: "ignore", stderr: Bun.file(join(dir, "child.err")) });
}

async function scriptQuestReady(dir: string, child: ReturnType<typeof spawnScriptQuest>) {
  const marker = join(dir, "ready");
  const deadline = performance.now() + 30_000;
  while (!existsSync(marker) && child.exitCode === null && child.signalCode === null && performance.now() < deadline) {
    await Bun.sleep(20);
  }
  if (!existsSync(marker)) throw new Error(`script runner did not enter: ${readFileSync(join(dir, "child.err"), "utf8")}`);
  return JSON.parse(readFileSync(marker, "utf8")) as { id: string; url: string; token: string };
}

type QuestGet = (path: string) => Promise<Response> | Response;

async function questJson(get: QuestGet, path: string) {
  const response = await get(path);
  expect(response.status).toBe(200);
  return await response.json();
}

async function expectScriptRunning(get: QuestGet, id: string) {
  const board = await questJson(get, "/api/quests");
  const detail = await questJson(get, `/api/quests/${id}`);
  const steps = (await questJson(get, `/api/quests/${id}/steps`)) as Array<{ id: string; status: string; attempts: number }>;
  expect(steps).toEqual([expect.objectContaining({ id: "execute", kind: "script", status: "running" })]);
  expect(detail).toMatchObject({ id, steps, sessionId: null, sessions: [] });
  expect(board).toEqual([expect.objectContaining({ id, status: "running", lane: "working" })]);
  expect(detail).toMatchObject({ status: "running", lane: "working" });
  return steps[0]?.attempts ?? 0;
}

async function interruptScriptQuest(dir: string) {
  const child = spawnScriptQuest(dir);
  try {
    const { id, url, token } = await scriptQuestReady(dir, child);
    const attempts = await expectScriptRunning((path) => fetch(new URL(path, url), { headers: { authorization: `Bearer ${token}` } }), id);
    expect(attempts).toBe(1);
    return { id, attempts };
  } finally {
    child.kill("SIGKILL");
    await child.exited;
  }
}

async function recoverScriptQuest(dir: string, interrupted: Awaited<ReturnType<typeof interruptScriptQuest>>) {
  const { id, attempts } = interrupted;
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const fake = makeFakePorts();
  const runScript = fake.ports.script.run;
  fake.ports.script.run = async (args) => {
    entered.resolve();
    await release.promise;
    return await runScript(args);
  };
  const engine = new QuestService({
    dbPath: join(dir, "arise.db"),
    home: join(dir, "home"),
    stopFile: join(dir, "STOP"),
    ports: fake.ports,
    env: createEnv({}),
    runtimes: () => fake.runtimeRegistry,
  });
  const dispatcher = engine.config.base.dispatcher;
  try {
    const api = scenarioApi(engine, dir);
    const get = (path: string) =>
      api(
        new Request(`http://localhost${path}`, {
          headers: { authorization: `Bearer ${engine.env("ARISE_API_TOKEN")}` },
        }),
      );
    await engine.recover();
    const resumed = await Promise.race([entered.promise.then(() => true), Bun.sleep(10_000).then(() => false)]);
    expect(resumed).toBe(true);
    expect(await expectScriptRunning(get, id)).toBeGreaterThan(attempts);
    release.resolve();
    await dispatcher.idle();
    return await questJson(get, `/api/quests/${id}`);
  } finally {
    release.resolve();
    await dispatcher.idle();
    engine.close();
  }
}

test("a script-only quest shows Running during execution and after crash recovery", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-script-crash-"));
  try {
    const home = join(dir, "home");
    mkdirSync(join(home, "pipelines"), { recursive: true });
    writeFileSync(join(home, "config.yaml"), "configVersion: 1\n");
    writeFileSync(join(home, "pipelines", "script-only.yaml"), "steps:\n  - { id: execute, uses: script, with: { run: hold.sh } }\n");
    const detail = await recoverScriptQuest(dir, await interruptScriptQuest(dir));
    expect(detail).toMatchObject({ status: "done", lane: "done", steps: [expect.objectContaining({ id: "execute", status: "success" })] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
