import { expect, test } from "bun:test";
import type { ScriptRunArgs } from "@arise/sdk";
import { caps, defineAction, outcome, z } from "@arise/sdk/plugin";
import { manifestAction } from "../actions/manifests.js";
import { ActionRegistry } from "../actions/registry.js";
import { parseConfig } from "../config.js";
import { makeFakePorts } from "../__tests__/fakes.js";
import { Lifecycle } from "../lifecycle.js";
import { QuestExecutor } from "../quest-executor.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { Store } from "../store/index.js";
import { AGENTS, tree } from "../test-support.js";
import type { EngineDeps } from "./deps.js";
import { hasSignal, parallelSafe } from "./run-action.js";
import { StepRuns } from "./step-runs.js";

test("looks up signal handlers and parallel-safety from the action registry", () => {
  const home = tree({
    ...AGENTS,
    "pipelines/p.yaml":
      "steps:\n  - id: a\n    uses: approval\n    with: {}\n  - id: b\n    uses: channel.send\n    with:\n      message: hi\n",
  });
  const registries = loadRegistries(standardLayers(home, null));
  const store = new Store();
  const d = {
    ...registries,
    store,
    life: new Lifecycle(store),
    config: parseConfig(""),
    actions: new ActionRegistry(),
    runs: new StepRuns(),
  } as EngineDeps;
  const approval = registries.pipelines.get("p")?.value.steps[0];
  const notify = registries.pipelines.get("p")?.value.steps[1];
  expect(approval && hasSignal(d, approval)).toBe(true);
  expect(notify && parallelSafe(d, notify)).toBe(true);
});

const MAPPED = [
  "steps:",
  "  - { id: a, uses: demo.produce }",
  "  - id: b",
  "    uses: demo.consume",
  "    needs: [a]",
  "    with:",
  "      n: '{{steps.a.outputs.count}}'",
  "      nested:",
  "        meta: '{{steps.a.outputs.meta}}'",
  "        label: 'n={{steps.a.outputs.count}}'",
  "      text: '{{steps.a.outputs.text}}'",
].join("\n");

function mappedActions() {
  const produce = defineAction({
    id: "demo.produce",
    options: z.object({}),
    outputs: z.object({ count: z.number(), meta: z.object({ k: z.string() }), text: z.string() }),
    run: async () => outcome("success", "ok", { count: 7, meta: { k: "v" }, text: "see {{title}}" }),
  });
  const consume = manifestAction({
    id: "demo.consume",
    with: {
      type: "object",
      additionalProperties: false,
      required: ["n", "nested", "text"],
      properties: {
        n: { type: "number" },
        nested: {
          type: "object",
          additionalProperties: false,
          required: ["meta", "label"],
          properties: { meta: { type: "object" }, label: { type: "string" } },
        },
        text: { type: "string" },
      },
    },
    outputs: { type: "object", properties: { n: { type: "number" } } },
    run: "consume.sh",
  });
  const actions = new ActionRegistry();
  actions.register(produce);
  actions.register(consume);
  return actions;
}

function runMapped(yaml: string, replies: Partial<{ stdout: string }>[] = []) {
  const queue = [...replies];
  const calls: ScriptRunArgs[] = [];
  const fake = makeFakePorts({
    script: (a) => {
      calls.push(a);
      return queue.shift() ?? { stdout: JSON.stringify({ outcome: "success", detail: "ok", outputs: { n: 7 } }) };
    },
  });
  const home = tree({ ...AGENTS, "pipelines/p.yaml": yaml });
  const actions = mappedActions();
  const registries = loadRegistries(standardLayers(home, null), {}, actions.sets());
  const store = new Store();
  const life = new Lifecycle(store);
  const engine = new QuestExecutor({
    store,
    life,
    ports: fake.ports,
    runtimeRegistry: fake.runtimeRegistry,
    channelSet: fake.channels,
    config: parseConfig(""),
    stopFileExists: () => false,
    registries,
    actions,
  });
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const status = () => Object.fromEntries(store.steps.list(questId).map((s) => [s.step_id, s.status]));
  return { engine, store, questId, status, calls };
}

test("resolves nested typed outputs into consumer options before parse and script dispatch", async () => {
  const t = runMapped(MAPPED);
  await t.engine.run(t.questId);
  expect(t.status()).toEqual({ a: "success", b: "success" });
  expect(t.calls).toHaveLength(1);
  const input = JSON.parse(t.calls[0]?.input ?? "{}");
  expect(input.params).toEqual({ n: 7, nested: { meta: { k: "v" }, label: "n=7" }, text: "see {{title}}" });
});

test("rejects unresolved numeric templates before dispatching the consumer script", async () => {
  const t = runMapped(MAPPED.replaceAll("{{steps.a.outputs.count}}", "{{steps.a.outputs.missing}}"));
  await t.engine.run(t.questId);
  expect(t.status()["a"]).toBe("success");
  expect(t.status()["b"]).toBe("fail");
  expect(t.calls).toEqual([]);
});

function textProduce() {
  return defineAction({
    id: "demo.produce",
    options: z.object({}),
    outputs: z.object({ text: z.string() }),
    run: async () => outcome("success", "ok", { text: "see {{title}}" }),
  });
}

function runCore(yaml: string, extra: Record<string, string> = {}) {
  const actions = new ActionRegistry();
  actions.register(textProduce());
  actions.register(
    defineAction({
      id: "repo.diff",
      options: z.object({}),
      outputs: z.object({ diff: z.string() }),
      requires: [caps.repo],
      run: async (ctx) => outcome("success", "", { diff: await ctx.use(caps.repo).diff() }),
    }),
  );
  const fake = makeFakePorts();
  const commits: string[] = [];
  const save = fake.ports.repo.save.bind(fake.ports.repo);
  fake.ports.repo.save = async (dir, message) => {
    commits.push(message);
    return save(dir, message);
  };
  const shells: string[] = [];
  const shellRun = fake.ports.shell.run.bind(fake.ports.shell);
  fake.ports.shell.run = async (dir, commands) => {
    shells.push(...commands.map((command) => command.run));
    return shellRun(dir, commands);
  };
  const home = tree({
    "config.yaml": "configVersion: 1\n",
    ...(extra["config.yaml"] === undefined ? AGENTS : {}),
    ...extra,
    "pipelines/p.yaml": yaml,
  });
  const registries = loadRegistries(standardLayers(home, null));
  const store = new Store();
  const life = new Lifecycle(store);
  const engine = new QuestExecutor({
    store,
    life,
    ports: fake.ports,
    runtimeRegistry: fake.runtimeRegistry,
    channelSet: fake.channels,
    config: parseConfig(""),
    stopFileExists: () => false,
    registries,
    actions,
  });
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const status = () => Object.fromEntries(store.steps.list(questId).map((s) => [s.step_id, s.status]));
  return { engine, fake, questId, status, commits, shells };
}

test("does not re-render generated text into a core agent prompt, commit, script args or shell", async () => {
  const agent = runCore(
    [
      "steps:",
      "  - id: a",
      "    uses: demo.produce",
      "  - id: b",
      "    uses: agent",
      "    needs:",
      "      - a",
      "    with:",
      "      agent: worker",
      '      prompt: "{{steps.a.outputs.text}}"',
      '      checkpoint: "{{steps.a.outputs.text}}"',
    ].join("\n"),
  );
  await agent.engine.run(agent.questId);
  expect(agent.status()).toEqual({ a: "success", b: "success" });
  expect(agent.fake.prompts[0]?.prompt).toBe("see {{title}}");
  expect(agent.commits).toEqual(["see {{title}}"]);

  const file = runCore(
    [
      "steps:",
      "  - { id: a, uses: demo.produce }",
      "  - { id: b, uses: script, needs: [a], with: { run: 'x.sh', args: ['{{steps.a.outputs.text}}'] } }",
    ].join("\n"),
  );
  await file.engine.run(file.questId);
  expect(file.status()).toEqual({ a: "success", b: "success" });
  expect(file.fake.scriptCalls[0]?.args).toEqual(["see {{title}}"]);

  const shell = runCore(
    [
      "steps:",
      "  - { id: a, uses: demo.produce }",
      "  - { id: b, uses: script, needs: [a], with: { shell: '{{steps.a.outputs.text}}' } }",
    ].join("\n"),
  );
  await shell.engine.run(shell.questId);
  expect(shell.status()).toEqual({ a: "success", b: "success" });
  expect(shell.shells).toEqual(["see {{title}}"]);
});

test("the diff reaches an agent prompt only through the output of a repo.diff step", async () => {
  const t = runCore(
    "steps:\n  - { id: d, uses: repo.diff }\n  - { id: a, uses: agent, needs: [d], with: { agent: scout, prompt: 'review {{ steps.d.outputs.diff }}' } }\n",
  );
  await t.engine.run(t.questId);
  expect(t.status()).toEqual({ d: "success", a: "success" });
  expect(t.fake.prompts[0]?.prompt).toBe("review diff");
  const magic = runCore("steps:\n  - { id: a, uses: agent, with: { agent: scout, prompt: 'review {{repo.diff}}' } }\n", {
    "config.yaml": "configVersion: 1\n",
    "agents/scout.yaml": "model: test/read\n",
  });
  await magic.engine.run(magic.questId);
  expect(magic.status()["a"]).toBe("success");
  expect(magic.fake.prompts[0]?.prompt).toBe("review {{repo.diff}}");
});
