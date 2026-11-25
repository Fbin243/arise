import { describe, expect, it } from "bun:test";
import { parseConfig } from "../config.js";
import { makeFakePorts } from "../__tests__/fakes.js";
import { Lifecycle } from "../lifecycle.js";
import { QuestExecutor } from "../quest-executor.js";
import type { AgentRunArgs } from "@arise/sdk";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { Store } from "../store/index.js";
import { agentDef } from "../__tests__/automation.js";
import { bindingIds, renderSystem, resolveBinding } from "./binding.js";
import { tree } from "../test-support.js";

const HOME = {
  "skills/style/SKILL.md": "---\ndescription: house style\n---\nUse tabs.",
  "skills/extra/SKILL.md": "Be brief.",
  "tools/lint.yaml": "command: eslint\nargs: [file.ts]\ndescription: lint a file\n",
  "mcps/docs.yaml": "command: docs-mcp\nenv:\n  TOKEN: DOCS_TOKEN\n",
  "agents/implementer.yaml":
    "model: test/work\nskills:\n  - style\nruntimeOptions:\n  opencode:\n    tools:\n      lint: true\npermissions:\n  workspace: write\n",
  "agents/reviewer.yaml": "model: test/read\n",
};

function setup(files: Record<string, string>, pipeline: string) {
  const home = tree({ "config.yaml": "configVersion: 1\n", ...HOME, ...files });
  const registries = loadRegistries(standardLayers(home, null));
  const store = new Store();
  const life = new Lifecycle(store);
  const fake = makeFakePorts();
  const runs: AgentRunArgs[] = [];
  const run = fake.agent.runAgent.bind(fake.agent);
  fake.agent.runAgent = (a) => {
    runs.push(a);
    return run(a);
  };
  const engine = new QuestExecutor({
    store,
    life,
    ports: fake.ports,
    runtimeRegistry: fake.runtimeRegistry,
    channelSet: fake.channels,
    config: parseConfig(""),
    stopFileExists: () => false,
    registries,
  });
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", pipeline);
  const status = () => Object.fromEntries(store.steps.list(questId).map((s) => [s.step_id, s.status]));
  return { registries, store, life, fake, engine, questId, runs, status };
}

describe("runtime binding", () => {
  it("adds step skills, tools and mcps to the bot defaults", async () => {
    const ctx = setup(
      {
        "pipelines/p.yaml":
          "steps:\n  - id: a\n    uses: agent\n    with:\n      prompt: go\n      skills:\n        - extra\n        - style\n      mcps:\n        - docs\n      agent: implementer\n",
      },
      "p",
    );
    await ctx.engine.run(ctx.questId);
    const b = ctx.runs[0]?.binding;
    expect(ctx.runs[0]?.step).toBe("a");
    expect(b?.permissions.workspace).toBe("write");
    expect(b?.skills.map((s) => s.id)).toEqual(["style", "extra"]);
    expect(b?.tools.map((t) => t.id)).toEqual(["lint"]);
    expect(b?.mcps).toEqual([{ id: "docs", description: "", command: "docs-mcp", args: [], env: { TOKEN: "DOCS_TOKEN" }, headers: {} }]);
    expect(ctx.store.costs.list(ctx.questId)[0]).toMatchObject({ step: "a", model: "test/work", session_id: `s-${ctx.questId}` });
  });

  it("renders only the explicit system without capability prompt hints", () => {
    const ctx = setup({ "pipelines/p.yaml": "steps:\n  - id: a\n    uses: channel.send\n    with: {}\n" }, "p");
    const bot = ctx.registries.agents.get("implementer")?.value;
    if (!bot) throw new Error("no bot");
    const sys = renderSystem(resolveBinding(ctx.registries, bot));
    expect(sys).toBe(bot.system.trim());
    expect(sys).not.toContain("Use tabs.");
    expect(sys).not.toContain("eslint");
    expect(renderSystem({ ...resolveBinding(ctx.registries, bot), system: "  Instructions  " })).toBe("Instructions");
    expect(renderSystem(resolveBinding(ctx.registries, bot))).toBe(sys);
  });

  it("rejects unknown capabilities at runtime", () => {
    const ctx = setup({ "pipelines/p.yaml": "steps:\n  - id: a\n    uses: channel.send\n    with: {}\n" }, "p");
    const bot = ctx.registries.agents.get("reviewer")?.value;
    if (!bot) throw new Error("no bot");
    expect(() => resolveBinding(ctx.registries, bot, { skills: ["nope"], tools: [], mcps: [] })).toThrow("unknown skill nope");
  });

  it("does not treat disabled opencode tools as arise tools", () => {
    const agent = agentDef({
      id: "w",
      model: "p/m",
      runtimeOptions: { opencode: { tools: { bash: false, lint: true, missing: true } } },
    });
    expect(bindingIds(agent).tools).toEqual(["lint", "missing"]);
    const ctx = setup({ "pipelines/p.yaml": "steps:\n  - id: a\n    uses: channel.send\n    with: {}\n" }, "p");
    expect(resolveBinding(ctx.registries, agent).tools.map((t) => t.id)).toEqual(["lint"]);
  });
});
