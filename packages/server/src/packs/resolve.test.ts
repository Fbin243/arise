import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createScriptRunner } from "@arise/adapters";
import { makeFakePorts } from "@arise/core";
import { QuestService } from "../app/quest-service.js";
import { createEnv } from "../app/env.js";
import { readProcessEnv } from "../boot/env.js";
import { helloFiles } from "./hello-pack.js";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { addWatch } from "../app/watch-ops.js";
import { findWatcher } from "../app/watch-defs.js";
import { deleteEntry, getEntry, listEntries, setEnabled, targetOf } from "../app/registry-store.js";
import { ModuleHost } from "../app/module-host.js";
import { manifestText } from "./test-support.js";
import { originOf } from "./registry.js";
import { type Fixture, install, writeTree } from "./test-support.js";
import { E2E_TIMEOUT_MS, IntegrationTasks, RepositoryFixtures, closeIntegrationTests } from "./__tests__/integration-support.js";

const open: QuestService[] = [];
const repositories = new RepositoryFixtures();
const tasks = new IntegrationTasks();

beforeAll(async () => {
  repositories.define("hello", { "acme/hello": [{ files: helloFiles(), tag: "v1.0.0" }] });
  repositories.define("fresh", { "acme/hello": [{ files: helloFiles(), tag: "v1.0.0" }] });
  repositories.define("guarded", {
    "acme/guarded": [
      {
        files: pack("acme/guarded", {
          "guardrails/allow.yaml": "run: scripts/allow.py\non:\n  - beforeStep\n",
          "scripts/allow.py": 'print(\'{"decision":"allow"}\')\n',
          "pipelines/full.yaml": `guardrails: [acme/guarded:allow]\n${PIPE}`,
          "pipelines/short.yaml": `guardrails: [allow]\n${PIPE}`,
        }),
        tag: "v1",
      },
    ],
  });
  repositories.define("ambiguous", {
    "a/one": [{ files: pack("a/one", { "agents/helper.yaml": AGENT, "pipelines/p.yaml": PIPE }), tag: "v1" }],
    "b/two": [
      {
        files: pack("b/two", {
          "agents/helper.yaml": AGENT,
          "pipelines/q.yaml": "steps:\n  - id: s\n    uses: agent\n    with: { agent: helper, prompt: hi }\n",
        }),
        tag: "v1",
      },
    ],
  });
  repositories.define("precedence", {
    "a/one": [{ files: pack("a/one", { "pipelines/p.yaml": PIPE }), tag: "v1" }],
    "b/two": [{ files: pack("b/two", { "pipelines/p.yaml": PIPE }), tag: "v1" }],
  });
  repositories.define("general", { "acme/hello": [{ files: { ...helloFiles(), "pipelines/general.yaml": PIPE }, tag: "v1" }] });
  repositories.define("calls", {
    "acme/hello": [
      {
        files: {
          ...helloFiles(),
          "agents/helper.yaml": "name: Helper\nruntime: opencode\nmodel: test/m\npermissions: { workspace: read }\n",
          "pipelines/parent.yaml":
            "steps:\n  - id: child\n    uses: pipeline.call\n    with: { pipeline: 'acme/hello:child', prompt: hi }\n",
          "pipelines/child.yaml":
            "steps:\n  - id: talk\n    uses: agent\n    with: { agent: 'acme/hello:helper', prompt: hi }\n  - id: say\n    needs: [talk]\n    uses: acme/hello:hello.say\n    with: { name: Ada }\n",
        },
        tag: "v1",
      },
    ],
  });
  repositories.define("scope", {
    "acme/hello": [
      {
        tag: "v1",
        files: {
          ...helloFiles(),
          "channels/mail.yaml": "send: scripts/deliver.ts\n",
          "scripts/deliver.ts": 'await Bun.write("delivered.txt", process.env.ARISE_PACK_DIR ?? "");\n',
          "watchers/poll.yaml": "run: scripts/poll.ts\nparams: { type: object }\nemits: [custom.scope]\nevery: 1m\n",
          "scripts/poll.ts":
            'console.log(JSON.stringify({ events: [{ name: "custom.scope", payload: { dir: process.env.ARISE_PACK_DIR } }] }));\n',
        },
      },
    ],
    "other/mail": [
      {
        tag: "v1",
        files: {
          "arise-pack.yaml": manifestText({ id: "other/mail" }),
          "channels/mail.yaml": "send: scripts/deliver.ts\n",
          "scripts/deliver.ts": 'await Bun.write("other.txt", "wrong scope");\n',
        },
      },
    ],
  });
  await repositories.seed("hello", ["github:acme/hello@v1.0.0"]);
}, E2E_TIMEOUT_MS);

afterEach(() => closeIntegrationTests(open, tasks), E2E_TIMEOUT_MS);
afterAll(() => repositories.close());

function fixture(scenario = "hello"): Fixture {
  return repositories.fixture(scenario);
}

function boot(f: Fixture, config = ""): QuestService {
  if (config !== "") writeTree(f.home, { "config.yaml": config });
  const fake = makeFakePorts();
  const env = createEnv(readProcessEnv());
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: { ...fake.ports, script: createScriptRunner(() => env.inherited()) },
    stopFile: join(f.root, "STOP"),
    home: f.home,
    env,
    runtimes: () => fake.runtimeRegistry,
  });
  open.push(engine);
  engine.config.loadRepos();
  return engine;
}

async function settle(engine: QuestService): Promise<void> {
  for (let i = 0; i < 20; i++) {
    engine.outbox.drain();
    await engine.worker.tick(Date.now() + 1000);
    await engine.worker.idle();
    await Promise.all(engine.config.runtimes().map((runtime) => runtime.dispatcher.idle()));
    engine.outbox.drain();
    if (engine.store.jobs.due(Date.now() + 1000).length === 0) return;
  }
  throw new Error("execution did not reach quiescence after 20 job batches");
}

describe("namespaced registry from an installed pack", () => {
  test(
    "entries get full ids, an origin and unambiguous short names",
    () =>
      tasks.run(async () => {
        const f = fixture("fresh");
        await install(f, "github:acme/hello@v1.0.0");
        const engine = boot(f);
        expect(engine.reloadAll()).toEqual([]);
        const { registries } = engine.config.base.pipeline;
        expect([...registries.pipelines.keys()]).toContain("acme/hello:greet");
        expect(registries.pipelines.get("greet")?.id).toBe("acme/hello:greet");
        expect(registries.pipelines.get("acme/hello:greet")?.source).toBe("user");
        expect(engine.config.base.pipeline.actions.has("hello.say")).toBe(true);
        expect(engine.config.base.pipeline.actions.has("acme/hello:hello.say")).toBe(true);
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "a quest runs the pack pipeline, its action script and sees the pack config",
    () =>
      tasks.run(async () => {
        const f = fixture();
        const engine = boot(f, "configVersion: 1\npacks:\n  acme/hello:\n    config:\n      queue: vip\n");
        expect(engine.reloadAll()).toEqual([]);
        const id = await engine.commands.start(null, "hi", { pipeline: "greet", facts: { who: "Ada" } });
        await settle(engine);
        const quest = engine.store.quests.must(id);
        expect(quest.pipeline).toBe("acme/hello:greet");
        expect(quest.completed).toBe(1);
        const output = engine.store.outputs.all(id)["say"];
        expect(output).toMatchObject({ greeting: "hello Ada", pack: "acme/hello", queue: "vip" });
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "a trigger of the pack filters through its own script and starts the pack pipeline",
    () =>
      tasks.run(async () => {
        const f = fixture();
        const engine = boot(f);
        expect(engine.reloadAll()).toEqual([]);
        engine.bus.emit("custom.hello.requested", { who: "Grace" });
        await settle(engine);
        const [id] = engine.store.quests.ids();
        expect(engine.store.facts.all(id ?? "")["who"]).toBe("Grace");
        expect(engine.store.quests.must(id ?? "").completed).toBe(1);
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "unknown guardrail references are reported when the registry loads",
    () =>
      tasks.run(async () => {
        const f = fixture("guarded");
        await install(f, "github:acme/guarded@v1");
        const engine = boot(f);
        writeTree(f.home, { "pipelines/bad.yaml": `guardrails: [acme/guarded:missing]\n${PIPE}` });
        expect(engine.reloadAll().join("\n")).toContain('pipeline bad: unknown guardrail "acme/guarded:missing"');
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "full and short guardrails execute from the installed pack and honor user overrides",
    () =>
      tasks.run(async () => {
        const f = fixture("guarded");
        await install(f, "github:acme/guarded@v1");
        const engine = boot(f);
        expect(engine.reloadAll()).toEqual([]);
        for (const pipeline of ["full", "short"]) {
          const id = await engine.commands.start(null, "test", { pipeline });
          await engine.config.base.dispatcher.idle();
          expect(engine.store.quests.must(id).completed).toBe(1);
        }
        writeTree(f.home, {
          "guardrails/allow.yaml": "run: scripts/block.py\non:\n  - beforeStep\n",
          "scripts/block.py": 'print(\'{"decision":"block","reason":"user override"}\')\n',
        });
        expect(engine.reloadAll()).toEqual([]);
        const id = await engine.commands.start(null, "test", { pipeline: "full" });
        await engine.config.base.dispatcher.idle();
        expect(engine.store.steps.list(id)[0]?.detail).toContain("user override");
        expect(engine.store.quests.must(id).completed).toBe(0);
      }),
    E2E_TIMEOUT_MS,
  );
});

function pack(id: string, entries: Record<string, string>, version = "1.0.0"): Record<string, string> {
  return { "arise-pack.yaml": manifestText({ id, version }), ...entries };
}

const AGENT = "name: Helper\nruntime: opencode\nmodel: test/m\npermissions: { workspace: read }\n";
const PIPE = "steps:\n  - id: s\n    uses: script\n    with: { shell: echo }\n";

describe("precedence and ambiguity", () => {
  test(
    "two packs with the same short name are reachable by full id and flagged when the short name is used",
    () =>
      tasks.run(async () => {
        const f = fixture("ambiguous");
        await install(f, "github:a/one@v1");
        await install(f, "github:b/two@v1");
        const engine = boot(f);
        const problems = engine.reloadAll();
        const { registries } = engine.config.base.pipeline;
        expect(registries.agents.get("a/one:helper")?.id).toBe("a/one:helper");
        expect(registries.agents.get("helper")).toBeUndefined();
        expect(problems.join("\n")).toContain('unknown agent "helper"');
        expect(problems.join("\n")).toContain("ambiguous between a/one:helper, b/two:helper");
        expect(registries.pipelines.get("p")?.id).toBe("a/one:p");
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "a project pack wins over a user pack for short names, and user files win over any pack",
    () =>
      tasks.run(async () => {
        const f = fixture("precedence");
        await install(f, "github:a/one@v1");
        await install(f, "github:b/two@v1", f.projectScope);
        const engine = boot(f);
        const rt = engine.config.registerRepo(f.project);
        expect(engine.reloadAll()).toEqual([]);
        expect(rt.pipeline.registries.pipelines.get("p")?.id).toBe("b/two:p");
        expect(rt.pipeline.registries.pipelines.get("p")?.source).toBe("project");
        expect(engine.config.base.pipeline.registries.pipelines.get("p")?.id).toBe("a/one:p");
        writeTree(f.home, {
          "pipelines/p.yaml": "description: mine\nsteps:\n  - id: s\n    uses: script\n    with: { shell: echo mine }\n",
        });
        expect(engine.reloadAll()).toEqual([]);
        expect(engine.config.base.pipeline.registries.pipelines.get("p")?.source).toBe("user");
        expect(engine.config.base.pipeline.registries.pipelines.get("a/one:p")?.source).toBe("user");
        expect(engine.config.base.pipeline.registries.pipelines.get("a/one:p")?.value.description).toBe("mine");
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "entries remember their origin and the registry api lists them",
    () =>
      tasks.run(async () => {
        const f = fixture();
        const engine = boot(f);
        engine.reloadAll();
        const entry = engine.config.base.pipeline.registries.pipelines.get("greet");
        expect(entry && originOf(entry)).toEqual({ origin: "pack:acme/hello@1.0.0", pack: "acme/hello", short: "greet" });
        const view = getEntry(engine, "pipelines", "greet", undefined);
        expect(view).toMatchObject({ id: "acme/hello:greet", origin: "pack:acme/hello@1.0.0" });
        expect(listEntries(engine, "pipelines", undefined).items.map((i) => i.id)).toContain("acme/hello:greet");
        expect(() => setEnabled(engine, { kind: "pipelines", id: "greet", target: targetOf(engine, "user", undefined) }, false)).toThrow(
          /belongs to pack:acme\/hello@1.0.0/,
        );
        expect(() => deleteEntry(engine, "pipelines", "greet", targetOf(engine, "user", undefined))).toThrow(/belongs to pack:acme/);
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "config settings disable a pack, and an invalid pack config disables it with a problem",
    () =>
      tasks.run(async () => {
        const f = fixture();
        const engine = boot(f, "configVersion: 1\npacks:\n  acme/hello:\n    enabled: false\n");
        expect(engine.reloadAll()).toEqual([]);
        expect(engine.config.base.pipeline.registries.pipelines.has("greet")).toBe(false);
        expect(engine.config.basePacks[0]).toMatchObject({ id: "acme/hello", enabled: false });
        writeTree(f.home, { "config.yaml": "configVersion: 1\npacks:\n  acme/hello:\n    config:\n      queue: 5\n" });
        const problems = engine.reloadAll();
        expect(problems.join("\n")).toContain("config /queue");
        expect(engine.config.base.pipeline.registries.pipelines.has("greet")).toBe(false);
        writeTree(f.home, { "config.yaml": "configVersion: 1\npacks:\n  not-an-id:\n    enabled: true\n" });
        expect(engine.reloadAll().join("\n")).toContain("packs.not-an-id");
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "a tampered installed pack is not loaded",
    () =>
      tasks.run(async () => {
        const f = fixture();
        const file = join(f.home, "packs", "acme", "hello", "1.0.0", "pipelines", "greet.yaml");
        chmodSync(file, 0o644);
        writeFileSync(file, "steps: []\n");
        const engine = boot(f);
        expect(engine.reloadAll().join("\n")).toContain("differs from the locked");
        expect(engine.config.base.pipeline.registries.pipelines.has("greet")).toBe(false);
      }),
    E2E_TIMEOUT_MS,
  );

  test("builtin packs keep their plain ids and answer to the full id", () => {
    const f = fixture("builtin");
    const engine = new QuestService({
      dbPath: ":memory:",
      ports: makeFakePorts().ports,
      stopFile: join(f.root, "STOP"),
      home: f.home,
      env: createEnv(readProcessEnv()),
      runtimes: () => makeFakePorts().runtimeRegistry,
      modules: new ModuleHost({ env: () => undefined }),
    });
    open.push(engine);
    engine.reloadAll();
    const { registries } = engine.config.base.pipeline;
    expect(registries.pipelines.get("code-quest")?.id).toBe("code-quest");
    expect(registries.pipelines.get("arise/code:code-quest")?.id).toBe("code-quest");
    expect(registries.agents.get("planner")?.value.aliases).toContain("arise/code:planner");
    const origin = originOf(registries.pipelines.get("code-quest") ?? never());
    expect(origin?.origin).toBe("pack:arise/code@1.0.0");
    expect(engine.config.basePacks.map((p) => p.id)).toEqual(expect.arrayContaining(["arise/code", "arise/router"]));
    expect(engine.config.baseActions.get("arise/code:code.plan")?.owner).toBe("code");
    writeTree(f.home, {
      "config.yaml": "configVersion: 1\npacks:\n  arise/code:\n    config:\n      plan: { mode: direct }\n",
    });
    engine.reloadAll();
    expect(engine.config.baseActions.get("arise/code:code.plan")?.config).toMatchObject({ plan: { mode: "direct" } });
    writeTree(f.home, { "config.yaml": "configVersion: 1\npacks:\n  arise/code:\n    enabled: false\n" });
    engine.reloadAll();
    expect(engine.config.basePacks.find((p) => p.id === "arise/code")?.enabled).toBe(false);
    expect(engine.config.base.pipeline.registries.pipelines.has("code-quest")).toBe(false);
    expect(engine.config.baseActions.has("arise/code:code.plan")).toBe(false);
  });

  test("builtin watcher and parser references accept their full pack ids without loading remote code", () => {
    const f = fixture("builtin");
    const fake = makeFakePorts();
    const engine = new QuestService({
      dbPath: ":memory:",
      home: f.home,
      stopFile: join(f.root, "STOP"),
      ports: fake.ports,
      runtimes: () => fake.runtimeRegistry,
      env: createEnv({ GITHUB_TOKEN: "fixture", GITHUB_WEBHOOK_SECRET: "fixture" }),
      modules: new ModuleHost({ env: () => "fixture" }),
    });
    open.push(engine);
    engine.reloadAll();
    const actions = engine.config.baseActions;
    expect(actions.set.watcher("arise/github:github.pr-status")?.def.id).toBe("github.pr-status");
    expect(actions.set.provider("arise/github:github.hooks")?.def).toBe(actions.set.provider("github.hooks")?.def);
    expect(actions.sets().watchers.has("arise/github:github.pr-status")).toBe(true);
    expect(actions.sets().providers.has("arise/github:github.hooks")).toBe(true);
    expect(actions.sets().actionOptions("arise/code:code.plan", { researchRounds: -1 }).length).toBeGreaterThan(0);
    expect(actions.sets().watcherOptions("arise/github:github.pr-status", {}).length).toBeGreaterThan(0);
  });

  test(
    "pack entries override builtin defaults, while user entries override full action ids",
    () =>
      tasks.run(async () => {
        const f = fixture("general");
        await install(f, "github:acme/hello@v1");
        const engine = boot(f);
        expect(engine.reloadAll()).toEqual([]);
        expect(engine.config.baseRegistries.pipelines.get("general")?.id).toBe("acme/hello:general");
        writeTree(f.home, {
          "actions/hello.say.yaml": "run: scripts/mine.py\nwith: { type: object }\noutputs: { type: object }\n",
          "scripts/mine.py": 'print(\'{"outcome":"success","outputs":{"mine":true}}\')\n',
          "pipelines/full.yaml": "steps:\n  - id: say\n    uses: acme/hello:hello.say\n",
        });
        expect(engine.reloadAll()).toEqual([]);
        const id = await engine.commands.start(null, "test", { pipeline: "full" });
        await engine.config.base.dispatcher.idle();
        expect(engine.store.outputs.all(id)["say"]).toEqual({ mine: true });
        expect(engine.store.quests.must(id).completed).toBe(1);
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "full agent, action and child pipeline references execute through the production dispatcher",
    () =>
      tasks.run(async () => {
        const f = fixture("calls");
        await install(f, "github:acme/hello@v1");
        const engine = boot(f);
        expect(engine.reloadAll()).toEqual([]);
        const id = await engine.commands.start(null, "test", { pipeline: "acme/hello:parent" });
        await settle(engine);
        expect(engine.store.quests.must(id).completed).toBe(1);
        const child = engine.store.quests.all().find((q) => q.pipeline === "acme/hello:child");
        expect(child?.completed).toBe(1);
        expect(engine.store.outputs.all(child?.id ?? "")["say"]).toMatchObject({ greeting: "hello Ada", pack: "acme/hello" });
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "project watcher/channel definitions and inherited pack config stay in the quest's scope",
    () =>
      tasks.run(async () => {
        const f = fixture("scope");
        await install(f, "github:acme/hello@v1");
        const engine = boot(f);
        writeTree(join(f.project, ".arise"), {
          "config.yaml": "configVersion: 1\npacks:\n  acme/hello:\n    config: { queue: project }\n",
        });
        const rt = engine.config.registerRepo(f.project);
        expect(engine.reloadAll()).toEqual([]);
        const questId = engine.life.createQuest(rt.id, "scope", "greet");
        const userDir = join(f.home, "packs/acme/hello/1.0.0");
        const result = await engine.ports.script.run({
          path: join(userDir, "scripts/say.ts"),
          args: [],
          env: {},
          cwd: f.home,
          timeoutSec: 20,
          input: JSON.stringify({ quest: { id: questId }, params: { name: "Ada" } }),
        });
        expect(result).toMatchObject({ exitCode: 0, timedOut: false });
        expect(JSON.parse(result.stdout).outputs.queue).toBe("project");
        await install(f, "github:acme/hello@v1", f.projectScope);
        expect(engine.reloadAll()).toEqual([]);
        const projectDir = join(f.project, ".arise/packs/acme/hello/1.0.0");
        expect(findWatcher(engine, "poll", questId)?.entry.path).toBe(join(projectDir, "watchers/poll.yaml"));
        const { instance } = addWatch(engine, { watcher: "acme/hello:poll", params: {}, origin: "user", quest: questId });
        engine.automation.watches.trigger(instance);
        await engine.automation.watches.idle();
        expect(engine.store.events.bus(["custom.scope"], 0).map((event) => event.payload["dir"])).toEqual([projectDir]);
        const baseQuest = engine.life.createQuest(null, "base", "greet");
        await engine.channels.send("acme/hello:mail", { questId: baseQuest, kind: "info", text: "base" });
        await engine.channels.send("mail", { questId, kind: "info", text: "project" });
        expect(readFileSync(join(f.home, "delivered.txt"), "utf8")).toBe(userDir);
        expect(readFileSync(join(f.project, "delivered.txt"), "utf8")).toBe(projectDir);
        await install(f, "github:other/mail@v1", f.projectScope);
        expect(engine.reloadAll()).toEqual([]);
        await expect(engine.channels.send("mail", { questId, kind: "info", text: "ambiguous" })).rejects.toThrow("unknown notifier mail");
        await engine.channels.send("mail", { questId: baseQuest, kind: "info", text: "base remains unambiguous" });
        expect(readFileSync(join(f.home, "delivered.txt"), "utf8")).toBe(userDir);
      }),
    E2E_TIMEOUT_MS,
  );
});

function never(): never {
  throw new Error("missing");
}
