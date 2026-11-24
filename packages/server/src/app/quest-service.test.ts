import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { Store, makeFakePorts } from "@arise/core";
import { createEnv } from "./env.js";
import { QuestService } from "./quest-service.js";
import { setup } from "./test-support.js";

interface ScriptResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
}

function holdingService() {
  const dir = mkdtempSync(join(tmpdir(), "arise-shutdown-"));
  const home = join(dir, "home");
  mkdirSync(join(home, "pipelines"), { recursive: true });
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\n");
  writeFileSync(join(home, "pipelines", "hold.yaml"), "steps:\n  - id: held\n    uses: script\n    with: { run: scripts/held.py }\n");
  const fake = makeFakePorts();
  const entered = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<ScriptResult>();
  const dbPath = join(dir, "arise.db");
  const engine = new QuestService({
    dbPath,
    home,
    stopFile: join(dir, "STOP"),
    env: createEnv({}),
    runtimes: () => fake.runtimeRegistry,
    ports: {
      ...fake.ports,
      script: {
        run: () => {
          entered.resolve();
          return finish.promise;
        },
      },
    },
  });
  const release = () => finish.resolve({ exitCode: 0, stdout: "", stderr: "", timedOut: false, truncated: false });
  return { engine, entered: entered.promise, release, dbPath };
}

async function unhandledDuring(work: () => Promise<void>): Promise<unknown[]> {
  const seen: unknown[] = [];
  const listener = (error: unknown): void => {
    seen.push(error);
  };
  process.on("unhandledRejection", listener);
  try {
    await work();
    await Bun.sleep(25);
  } finally {
    process.off("unhandledRejection", listener);
  }
  return seen;
}

function settled(work: Promise<unknown>): Promise<boolean> {
  return Promise.race([work.then(() => true), Bun.sleep(40).then(() => false)]);
}

test("connecting a repository registers it once and tells every listener", async () => {
  const { engine, dir } = setup();
  const seen: string[] = [];
  const off = engine.onRepoAdded((added) => {
    seen.push(added);
  });
  const path = `${dir}/second`;
  Bun.spawnSync(["git", "init", "-q", path]);
  const rt = await engine.connectRepo(path);
  expect(engine.config.repoByPath(path)).toBe(rt);
  expect(seen).toEqual([path]);
  off();
  await engine.connectRepo(path);
  expect(seen).toEqual([path]);
});

test("adoptRepo refuses non repositories and reuses a known one", async () => {
  const { engine, rt, repo } = setup();
  expect(await engine.adoptRepo(repo)).toBe(rt.id);
  await expect(engine.adoptRepo("relative/path")).rejects.toThrow("not a git repository");
});

test("secrets are shared with the executors through the service", () => {
  const { engine } = setup();
  engine.secrets.set("ARISE_TEST_SECRET", "s3");
  expect(engine.env("ARISE_TEST_SECRET")).toBe("s3");
  engine.secrets.set("ARISE_TEST_SECRET", null);
  expect(engine.env("ARISE_TEST_SECRET")).toBeUndefined();
});

test("reloading reconciles automation and reports no problems for a valid home", () => {
  const { engine } = setup();
  expect(engine.reloadAll()).toEqual([]);
  expect(engine.agentRuntimes().list().length).toBeGreaterThan(0);
});

test("the job loop starts once, pumps on its own and stops", async () => {
  const { engine } = setup();
  engine.automation.startTimers();
  engine.automation.startTimers();
  engine.automation.pump();
  engine.automation.stopTimers();
  engine.automation.stopTimers();
  await engine.recover();
  expect(engine.recovery.latest()).toBeUndefined();
  engine.close();
});

test("the service exposes its cron, watch and query parts", () => {
  const { engine } = setup();
  expect(engine.automation.cron).toBeDefined();
  expect(engine.automation.watches).toBeDefined();
  expect(engine.queries.list()).toEqual([]);
});

test("shutdown waits for a busy dispatcher before closing the store and tolerates late callbacks", async () => {
  const { engine, entered, release } = holdingService();
  const id = await engine.commands.start(null, "hold", { pipeline: "hold" });
  await entered;
  expect(engine.config.base.dispatcher.busy(id)).toBe(true);
  engine.automation.startTimers();
  const errors = await unhandledDuring(async () => {
    const stopping = engine.shutdown(5000);
    expect(await settled(stopping)).toBe(false);
    expect(engine.store.quests.get(id)).toBeDefined();
    release();
    expect(await stopping).toBe(true);
    engine.close();
    engine.automation.pump();
    engine.automation.arm();
    engine.automation.startTimers();
    expect(await engine.shutdown(10)).toBe(true);
  });
  expect(errors).toEqual([]);
  expect(() => engine.store.quests.all()).toThrow();
});

test("shutdown that outlives its grace period leaves the store open for the late release", async () => {
  const { engine, entered, release } = holdingService();
  const id = await engine.commands.start(null, "hold", { pipeline: "hold" });
  await entered;
  const errors = await unhandledDuring(async () => {
    expect(await engine.shutdown(30)).toBe(false);
    expect(engine.store.quests.get(id)).toBeDefined();
    release();
    await engine.config.base.dispatcher.idle();
    expect(engine.store.quests.must(id).completed).toBe(1);
    expect(await engine.shutdown(1000)).toBe(true);
  });
  expect(errors).toEqual([]);
  expect(() => engine.store.quests.all()).toThrow();
});

test("shutdown lets an in-flight job finish and stops pumping new ones", async () => {
  const { engine, dbPath } = holdingService();
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  engine.worker.handle("test.slow", async () => {
    started.resolve();
    await gate.promise;
  });
  engine.worker.enqueue({ kind: "test.slow", payload: {} });
  engine.worker.enqueue({ kind: "test.slow", payload: {}, runAt: Date.now() + 60_000 });
  engine.automation.pump();
  await started.promise;
  const errors = await unhandledDuring(async () => {
    const stopping = engine.shutdown(5000);
    expect(await settled(stopping)).toBe(false);
    gate.resolve();
    expect(await stopping).toBe(true);
    engine.automation.pump();
  });
  expect(errors).toEqual([]);
  const reopened = new Store(dbPath);
  expect(reopened.jobs.claim("check", Date.now() + 1000)).toBeUndefined();
  reopened.close();
});
