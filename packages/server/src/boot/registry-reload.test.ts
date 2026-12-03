import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pino from "pino";
import { setup } from "../app/test-support.js";
import { writeLock } from "../packs/lock.js";
import { hashTree } from "../packs/tree.js";
import { startRegistryReload } from "./registry-reload.js";
import { manualRegistryNotifications } from "./registry-watch-fixture.js";

const EVENT_FILE = "events/demo.event.yaml";
const ACTION_FILE = "actions/demo.action.yml";
const WATCHER_FILE = "watchers/demo-watch.yaml";
const CRON_FILE = "cron/beat.yaml";
const PIPELINE_FILE = "pipelines/snapshot.yaml";
const EVENT = "schema: { type: object, required: [id], properties: { id: { type: string } } }\n";
const ACTION = "run: action.sh\nwith: { type: object }\noutputs: { type: object }\n";
const WATCHER = "run: poll.sh\nevery: 30s\n";
const CRON = "schedule: every 1m\nthen: { uses: event.emit, with: { event: custom.beat } }\n";
const NAME = "arise.config.reloaded";
const RELOAD_WAIT_MS = 4000;
const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function write(home: string, file: string, body: string): void {
  const path = join(home, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

function fixture(files: Record<string, string> = {}, options?: Parameters<typeof startRegistryReload>[3]) {
  const publish = { count: 0 };
  const ctx = setup({}, undefined, files, { onRegistriesReload: () => publish.count++ });
  mkdirSync(join(ctx.home, "watchers"), { recursive: true });
  ctx.engine.reloadAll();
  const logs: Array<Record<string, unknown>> = [];
  const log = pino({ level: "info" }, { write: (line) => logs.push(JSON.parse(line)) });
  const watcher = startRegistryReload(ctx.home, ctx.engine, log, { cdc: ctx.cdc, ...options });
  const events = () => ctx.engine.store.events.bus([NAME], 0);
  cleanups.push(() => {
    watcher?.stop();
    ctx.engine.close();
    rmSync(ctx.dir, { recursive: true, force: true });
  });
  return { ...ctx, watcher, events, logs, publish };
}

async function attempts(f: ReturnType<typeof fixture>, count: number) {
  const deadline = performance.now() + RELOAD_WAIT_MS;
  while (f.events().length < count && performance.now() < deadline) await Bun.sleep(10);
  const events = f.events();
  expect(events).toHaveLength(count);
  return events.at(-1);
}

async function streamOf(f: ReturnType<typeof fixture>) {
  const controller = new AbortController();
  const response = await f.app.request("/api/events", { signal: controller.signal });
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  const reader = response.body?.getReader();
  if (reader === undefined) throw new Error("Missing event stream body");
  cleanups.push(() => controller.abort());
  const decoder = new TextDecoder();
  const read = async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error("Event stream closed");
      const frame = decoder.decode(value);
      if (!frame.startsWith("event: ping")) return frame;
    }
  };
  const next = async (event: "ready" | "change") => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out waiting for SSE ${event}`)), RELOAD_WAIT_MS);
    });
    try {
      const frame = await Promise.race([read(), deadline]);
      expect(frame).toStartWith(`event: ${event}\n`);
      return frame;
    } finally {
      clearTimeout(timer);
    }
  };
  await next("ready");
  return () => next("change");
}

test("filesystem SSE publishes scoped atomic edits, invalid raw files and deletion without change rows", async () => {
  const f = fixture();
  const next = await streamOf(f);
  const before = f.engine.store.changes.latest();
  write(f.home, "agents/worker.md", "New instructions");
  expect(await next()).toContain('"entity":"registry","entity_id":"worker","kind":"agents"');
  expect(f.engine.config.baseRegistries.agents.get("worker")?.value.system).toBe("New instructions");

  const late = join(f.dir, "late");
  mkdirSync(late);
  const repo = f.engine.config.registerRepo(late);
  const project = join(late, ".arise");
  write(project, "cron/job.tmp", CRON);
  renameSync(join(project, "cron/job.tmp"), join(project, "cron/job.yaml"));
  expect(await next()).toContain(`"repoId":"${repo.id}","applied":true,"entity":"cron","entity_id":"job"`);
  expect(repo.pipeline.registries.cron.has("job")).toBe(true);
  expect(f.engine.store.changes.since(before).map(({ entity }) => entity)).toEqual(["events", "events"]);

  write(project, "config.yaml", "[");
  write(project, "cron/job.yaml", "[");
  const invalid = await next();
  expect(invalid).toContain('"applied":false,"entity":"config"');
  expect(invalid).toContain('"applied":false,"entity":"registry","entity_id":"job","kind":"cron"');
  expect(repo.pipeline.registries.cron.has("job")).toBe(true);
  const raw = await f.app.request(`/api/config?scope=project&repo=${repo.id}`);
  expect(await raw.json()).toMatchObject({ raw: "[", problems: [expect.any(String)] });
  const job = await f.app.request(`/api/cron/job?repo=${repo.id}`);
  expect(await job.json()).toMatchObject({ files: { [join(project, "cron/job.yaml")]: "[" }, doc: null });

  rmSync(join(project, "config.yaml"));
  rmSync(join(project, "cron/job.yaml"));
  const deleted = await next();
  expect(deleted).toContain('"applied":true,"entity":"cron","entity_id":"job"');
  expect(repo.pipeline.registries.cron.has("job")).toBe(false);
  write(late, "unrelated.yaml", "[");
  await Bun.sleep(350);
  expect(f.events()).toHaveLength(4);
}, 18_000);

test("successful project config notice is readable from the API immediately", async () => {
  const f = fixture();
  const dir = join(f.dir, "project-config");
  mkdirSync(dir);
  const repo = f.engine.config.registerRepo(dir);
  const next = await streamOf(f);
  write(join(dir, ".arise"), "config.yaml", "model: fresh/model\n");
  expect(await next()).toContain(`"repoId":"${repo.id}","applied":true,"entity":"config"`);
  const response = await f.app.request(`/api/config?scope=project&repo=${repo.id}`);
  expect(await response.json()).toMatchObject({ raw: "model: fresh/model\n", effective: { model: "fresh/model" } });
});

test("installed manifest notice is published after the packs API serves the updated metadata", async () => {
  const id = "demo/metadata";
  const version = "1.0.0";
  const path = `packs/${id}/${version}/arise-pack.yaml`;
  const manifest = `id: ${id}\nversion: ${version}\narise: '*'\n`;
  const f = fixture({ [path]: `${manifest}description: Before\n` });
  lockPack(f.home, id, version);
  expect(f.engine.reloadAll()).toEqual([]);
  const next = await streamOf(f);
  const initial = await f.app.request(`/api/packs/${id}`);
  expect(await initial.json()).toMatchObject({ description: "Before" });
  write(f.home, `${path}.tmp`, `${manifest}description: After\n`);
  renameSync(join(f.home, `${path}.tmp`), join(f.home, path));
  lockPack(f.home, id, version);
  expect(await next()).toContain('"repoId":null,"applied":true,"entity":"extensions"');
  const response = await f.app.request(`/api/packs/${id}`);
  expect(await response.json()).toMatchObject({ id, description: "After" });
});

test("cron run inserts and completions identify their job on SSE", async () => {
  const f = fixture();
  const next = await streamOf(f);
  f.engine.store.cron.insertRun({
    id: "demo-run",
    jobKey: "repo:job",
    jobId: "job",
    trigger: "manual",
    status: "running",
    startedAt: 1,
    finishedAt: null,
    detail: "",
  });
  f.cdc.tick();
  expect(await next()).toContain('"jobKey":"repo:job"');
  f.engine.store.cron.finishRun("demo-run", { status: "success", finishedAt: 2, detail: "", events: 0 });
  f.cdc.tick();
  expect(await next()).toContain('"jobKey":"repo:job"');
});

test("new on-disk watcher appears through the live HTTP API and actual CLI with the same home", async () => {
  const f = fixture();
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: f.rawApp.fetch });
  try {
    expect(await (await f.app.request("/api/watchers")).json()).toEqual({ items: [] });
    write(f.home, WATCHER_FILE, WATCHER);
    expect(await attempts(f, 1)).toMatchObject({ payload: { applied: true, source: "disk" }, source: "disk" });
    const response = await f.app.request("/api/watchers");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ items: [{ id: "demo-watch" }] });
    const cli = fileURLToPath(new URL("../../../cli/src/main.ts", import.meta.url));
    const result = Bun.spawn({
      cmd: [process.execPath, cli, "watch", "watchers", "--json"],
      cwd: f.dir,
      env: {
        HOME: f.dir,
        ARISE_HOME: f.home,
        ARISE_API_URL: server.url.origin,
        ARISE_API_TOKEN: "test-api-token",
        ARISE_TUNNEL: "none",
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: 20_000,
    });
    const [code, stdout, stderr] = await Promise.all([
      result.exited,
      new Response(result.stdout).text(),
      new Response(result.stderr).text(),
    ]);
    expect({ code, signal: result.signalCode, stderr }).toEqual({ code: 0, signal: null, stderr: "" });
    expect(JSON.parse(stdout)).toMatchObject({ data: { items: [{ id: "demo-watch" }] } });
  } finally {
    await server.stop(true);
  }
}, 30_000);

test("malformed mixed edits preserve live base and project references, events, triggers and automation until corrected", async () => {
  const notifications = manualRegistryNotifications();
  const f = fixture({ [EVENT_FILE]: EVENT, [ACTION_FILE]: ACTION, [CRON_FILE]: CRON }, { watch: notifications.watch });
  const save = (file: string, body: string) => {
    write(f.home, file, body);
    notifications.notify(join(f.home, dirname(file)), basename(file));
  };
  const { engine, rt } = f;
  const before = engine.config.baseRegistries;
  const beforeConfig = engine.config.baseConfig;
  const beforeRepo = rt.pipeline.engineDeps;
  const beforeDecl = engine.config.baseActions.eventDecl("demo.event");
  const beforeAction = engine.config.baseActions.get("demo.action")?.def;
  const beforeTriggers = engine.store.triggers.list();
  const beforePublication = f.publish.count;
  const reconcile = spyOn(engine.automation, "reconcile");
  save(CRON_FILE, CRON.replace("1m", "2m"));
  save(EVENT_FILE, "[");
  save(ACTION_FILE, ACTION.replace("action.sh", "changed.sh"));
  const rejected = await attempts(f, 1);
  expect(rejected?.payload).toMatchObject({ source: "disk", files: [ACTION_FILE, CRON_FILE, EVENT_FILE], applied: false });
  expect(rejected?.payload["problems"]).toEqual([expect.stringContaining(EVENT_FILE)]);
  expect(f.logs).toContainEqual(expect.objectContaining({ applied: false, problemCount: 1 }));
  expect(f.logs).toContainEqual(expect.objectContaining({ msg: expect.stringContaining("fix the listed problems") }));
  expect(engine.config.baseRegistries).toBe(before);
  expect(engine.config.baseConfig).toBe(beforeConfig);
  expect(rt.pipeline.engineDeps).toBe(beforeRepo);
  expect(engine.config.baseActions.eventDecl("demo.event")).toBe(beforeDecl);
  expect(engine.config.baseActions.get("demo.action")?.def).toBe(beforeAction);
  expect(() => engine.bus.emit("demo.event", { id: 1 })).toThrow("id:");
  expect(engine.store.triggers.list()).toEqual(beforeTriggers);
  expect(f.publish.count).toBe(beforePublication);
  expect(reconcile).not.toHaveBeenCalled();

  save(ACTION_FILE, "run: [");
  save(EVENT_FILE, EVENT.replace("string", "number"));
  expect((await attempts(f, 2))?.payload).toMatchObject({ applied: false, problems: [expect.stringContaining(ACTION_FILE)] });
  expect(engine.config.baseActions.eventDecl("demo.event")).toBe(beforeDecl);

  save(ACTION_FILE, ACTION.replace("action.sh", "changed.sh"));
  expect((await attempts(f, 3))?.payload).toMatchObject({ applied: true, problems: [] });
  expect(engine.config.baseRegistries).not.toBe(before);
  expect(rt.pipeline.engineDeps).not.toBe(beforeRepo);
  expect(engine.config.baseActions.get("demo.action")?.def).not.toBe(beforeAction);
  expect(engine.bus.emit("demo.event", { id: 1 })?.name).toBe("demo.event");
  expect(f.publish.count).toBe(beforePublication + 1);
  expect(reconcile).toHaveBeenCalledTimes(1);
  expect(f.logs).toContainEqual(expect.objectContaining({ applied: true, problemCount: 0 }));
}, 15_000);

test("project schema and config errors block the entire candidate without treating semantic warnings as load errors", () => {
  const f = fixture({ "config.yaml": "routes: [{ pipeline: missing }]\n" });
  const { engine, rt } = f;
  const before = engine.config.baseRegistries;
  write(f.home, WATCHER_FILE, WATCHER);
  write(join(rt.path, ".arise"), "watchers/project.yaml", "run: 123\n");
  expect(engine.reloadAll({ atomic: true })).toMatchObject({
    applied: false,
    problems: expect.arrayContaining([expect.stringContaining("watchers/project.yaml")]),
  });
  expect(engine.config.baseRegistries).toBe(before);
  rmSync(join(rt.path, ".arise", "watchers", "project.yaml"));
  write(join(rt.path, ".arise"), "config.yaml", "[");
  expect(engine.reloadAll({ atomic: true })).toMatchObject({
    applied: false,
    problems: [expect.stringContaining(join(rt.path, ".arise", "config.yaml"))],
  });
  expect(engine.config.baseRegistries).toBe(before);
  write(join(rt.path, ".arise"), "config.yaml", "{}");
  expect(engine.reloadAll({ atomic: true })).toMatchObject({
    applied: true,
    problems: expect.arrayContaining([expect.stringContaining("missing")]),
  });
  expect(engine.config.baseRegistries.watchers.has("demo-watch")).toBe(true);
});

function lockPack(home: string, id: string, version: string): void {
  writeLock(join(home, "packs.lock"), {
    lockVersion: 1,
    packs: {
      [id]: { version, source: id, commit: null, hash: hashTree(join(home, "packs", id, version)), dependencies: {}, explicit: true },
    },
  });
}

test("disk reload applies watcher edits despite unrelated disabled pack diagnostics", async () => {
  const id = "demo/unavailable";
  const version = "1.0.0";
  const directory = `packs/${id}/${version}`;
  const f = fixture({
    [`${directory}/arise-pack.yaml`]: `id: ${id}\nversion: ${version}\narise: '>=999'\nrequires: { integrations: [unavailable] }\n`,
  });
  lockPack(f.home, id, version);
  const problems = [expect.stringContaining("needs arise"), expect.stringContaining("requires integration unavailable")];
  expect(f.engine.reloadAll()).toEqual(expect.arrayContaining(problems));
  expect(f.engine.config.allPacks().find((pack) => pack.id === id)?.enabled).toBe(false);
  write(f.home, WATCHER_FILE, WATCHER);
  expect((await attempts(f, 1))?.payload).toMatchObject({ applied: true, problems: expect.arrayContaining(problems) });
  expect(f.engine.config.baseRegistries.watchers.has("demo-watch")).toBe(true);
  expect(f.engine.config.allPacks().find((pack) => pack.id === id)?.enabled).toBe(false);

  write(f.home, "config.yaml", `packs: { '${id}': { config: { unexpected: true } } }\n`);
  write(f.home, WATCHER_FILE, WATCHER.replace("poll.sh", "another.sh"));
  expect((await attempts(f, 2))?.payload).toMatchObject({
    applied: false,
    problems: expect.arrayContaining([expect.stringContaining("declares no config schema")]),
  });
  expect(f.engine.config.baseRegistries.watchers.get("demo-watch")?.value.run).toBe("poll.sh");
}, 10_000);

test("an installed manifest error rejects the disk candidate without dropping live pack definitions", async () => {
  const id = "demo/installed";
  const version = "1.0.0";
  const directory = `packs/${id}/${version}`;
  const manifestFile = `${directory}/arise-pack.yaml`;
  const manifest = `id: ${id}\nversion: ${version}\narise: '*'\n`;
  const f = fixture({ [manifestFile]: manifest, [`${directory}/watchers/from-pack.yaml`]: WATCHER });
  lockPack(f.home, id, version);
  expect(f.engine.reloadAll()).toEqual([]);
  const before = f.engine.config.baseRegistries;
  expect(before.watchers.get(`${id}:from-pack`)?.value.run).toBe("poll.sh");

  const failures = [
    { content: "[", error: "arise-pack.yaml:" },
    { content: manifest.replace(version, "invalid"), error: "arise-pack.yaml: version:" },
    { content: undefined, error: "arise-pack.yaml is missing" },
  ];
  for (const [i, failure] of failures.entries()) {
    if (failure.content === undefined) rmSync(join(f.home, manifestFile));
    else write(f.home, manifestFile, failure.content);
    write(f.home, WATCHER_FILE, WATCHER.replace("poll.sh", `poll-${String(i)}.sh`));
    expect((await attempts(f, i + 1))?.payload).toMatchObject({
      applied: false,
      problems: expect.arrayContaining([expect.stringContaining(`${join(f.home, manifestFile)}: pack ${id}@${version}: ${failure.error}`)]),
    });
    expect(f.engine.config.baseRegistries).toBe(before);
    expect(f.engine.config.baseRegistries.watchers.has("demo-watch")).toBe(false);
  }
  write(f.home, manifestFile, manifest);
  write(f.home, WATCHER_FILE, WATCHER);
  expect((await attempts(f, 4))?.payload).toMatchObject({ applied: true, problems: [] });
  expect(f.engine.config.baseRegistries.watchers.has(`${id}:from-pack`)).toBe(true);
  expect(f.engine.config.baseRegistries.watchers.has("demo-watch")).toBe(true);

  write(f.home, manifestFile, "[");
  expect(f.engine.reloadAll()).toEqual([]);
  expect(f.engine.config.baseRegistries.watchers.has(`${id}:from-pack`)).toBe(false);
}, 20_000);

test("reports reconciliation failures without mislabeling the installed candidate as rejected", async () => {
  const notifications = manualRegistryNotifications();
  const f = fixture({}, { watch: notifications.watch });
  spyOn(f.engine.automation, "reconcile").mockImplementationOnce(() => {
    throw new Error("automation unavailable");
  });
  write(f.home, WATCHER_FILE, WATCHER);
  notifications.notify(join(f.home, dirname(WATCHER_FILE)), basename(WATCHER_FILE));
  expect((await attempts(f, 1))?.payload).toMatchObject({
    applied: true,
    files: [WATCHER_FILE],
    problems: [expect.stringContaining("automation unavailable")],
  });
  expect(f.logs).toContainEqual(expect.objectContaining({ level: 40, applied: true, problemCount: 1 }));
  expect(f.engine.config.baseRegistries.watchers.has("demo-watch")).toBe(true);
}, 10_000);

test("automatic reload is a startup opt-out, not a live toggle", async () => {
  const f = fixture({ "config.yaml": "registry: { autoReload: false }\n" });
  expect(f.watcher).toBeUndefined();
  write(f.home, "config.yaml", "registry: { autoReload: true }\n");
  write(f.home, WATCHER_FILE, WATCHER);
  await Bun.sleep(400);
  expect(f.engine.config.baseRegistries.watchers.has("demo-watch")).toBe(false);
  expect(f.events()).toEqual([]);
});

test("disk changes queued before startup readiness apply when the daemon becomes ready", async () => {
  const notifications = manualRegistryNotifications();
  const checked = Promise.withResolvers<void>();
  let ready = false;
  const options = {
    watch: notifications.watch,
    ready: () => {
      checked.resolve();
      return ready;
    },
  };
  const f = fixture({}, options);
  write(f.home, WATCHER_FILE, WATCHER);
  notifications.notify(join(f.home, "watchers"), basename(WATCHER_FILE));
  await checked.promise;
  expect(f.events()).toEqual([]);
  ready = true;
  expect((await attempts(f, 1))?.payload).toMatchObject({ applied: true, files: [WATCHER_FILE] });
}, 10_000);

test("maintenance defers disk batches and shutdown cancels queued work", async () => {
  const f = fixture();
  expect(f.engine.maintenance.begin("fixture")).toBe(true);
  expect(f.engine.reloadAll({ atomic: true })).toMatchObject({ applied: false });
  write(f.home, WATCHER_FILE, WATCHER);
  await Bun.sleep(400);
  expect(f.events()).toEqual([]);
  expect(await f.engine.maintenance.releaseAsync("fixture")).toBe(true);
  expect((await attempts(f, 1))?.payload).toMatchObject({ applied: true });
  write(f.home, WATCHER_FILE, "run: corrected.sh");
  await Bun.sleep(40);
  f.watcher?.stop();
  await Bun.sleep(350);
  expect(f.events()).toHaveLength(1);
}, 10_000);

test("a running pipeline keeps its captured steps while new runs see the reloaded definition", async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const pipeline =
    "steps:\n  - { id: first, uses: script, with: { run: hold.sh } }\n  - { id: original, uses: script, needs: [first], with: { run: next.sh } }\n";
  const f = fixture({ [PIPELINE_FILE]: pipeline });
  const original = f.fake.ports.script.run.bind(f.fake.ports.script);
  spyOn(f.fake.ports.script, "run").mockImplementation(async (args) => {
    started.resolve();
    await release.promise;
    return original(args);
  });
  const id = f.engine.life.createQuest(null, "snapshot", "snapshot");
  const running = f.engine.config.base.pipeline.run(id);
  try {
    await Promise.race([
      started.promise,
      Bun.sleep(1000).then(() => {
        throw new Error("script did not start");
      }),
    ]);
    write(f.home, PIPELINE_FILE, pipeline.replace("original", "updated"));
    expect((await attempts(f, 1))?.payload).toMatchObject({ applied: true });
    expect(f.engine.config.base.pipeline.definition(id).steps.map((step) => step.id)).toEqual(["first", "updated"]);
  } finally {
    release.resolve();
    await running;
  }
  expect(f.engine.store.steps.list(id).map((step) => step.step_id)).toEqual(["first", "original"]);
}, 10_000);
