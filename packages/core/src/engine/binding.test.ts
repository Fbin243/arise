import { describe, expect, it } from "bun:test";
import { parseConfig } from "../config.js";
import { makeFakePorts } from "../__tests__/fakes.js";
import { Lifecycle } from "../lifecycle.js";
import { QuestExecutor } from "../quest-executor.js";
import type { AgentRunArgs } from "@arise/sdk";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { Store } from "../store/index.js";
import { AgentSchema } from "../registry/schemas.js";
import { bindingIds, renderSystem, resolveBinding } from "./binding.js";
import { tree } from "../test-support.js";

const HOME = {
  "skills/style/SKILL.md": "---\ndescription: house style\n---\nUse tabs.",
  "skills/extra/SKILL.md": "Be brief.",
  "tools/lint.yaml": "command: eslint\nargs: ['{{file}}']\ndescription: lint a file\n",
  "mcps/docs.yaml": "command: docs-mcp\nenv:\n  TOKEN: DOCS_TOKEN\n",
  "bots/implementer.yaml": "model: test/work\naccess: worktree-write\nskills: [style]\ntools: [lint]\n",
  "bots/reviewer.yaml": "model: test/read\n",
};

function setup(files: Record<string, string>, pipeline: string) {
  const home = tree({ ...HOME, ...files });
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
      { "pipelines/p.yaml": "steps:\n  - { id: a, kind: agent, bot: implementer, prompt: go, skills: [extra, style], mcps: [docs] }\n" },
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

  it("renders skills and tools into the system prompt deterministically", () => {
    const ctx = setup({ "pipelines/p.yaml": "steps:\n  - { id: a, kind: notify }\n" }, "p");
    const bot = ctx.registries.agents.get("implementer")?.value;
    if (!bot) throw new Error("no bot");
    const sys = renderSystem(resolveBinding(ctx.registries, bot));
    expect(sys).toContain("## Skill: style\nhouse style\n\nUse tabs.");
    expect(sys).toContain("- lint: lint a file\n  run: `eslint {{file}}`");
    expect(renderSystem(resolveBinding(ctx.registries, bot))).toBe(sys);
  });

  it("rejects unknown capabilities at runtime", () => {
    const ctx = setup({ "pipelines/p.yaml": "steps:\n  - { id: a, kind: notify }\n" }, "p");
    const bot = ctx.registries.agents.get("reviewer")?.value;
    if (!bot) throw new Error("no bot");
    expect(() => resolveBinding(ctx.registries, bot, { skills: ["nope"], tools: [], mcps: [] })).toThrow("unknown skill nope");
  });

  it("does not treat disabled opencode tools as arise tools", () => {
    const agent = AgentSchema.parse({
      id: "w",
      model: "p/m",
      runtimeOptions: { opencode: { tools: { bash: false, lint: true, missing: true } } },
    });
    expect(bindingIds(agent).tools).toEqual(["lint", "missing"]);
    const ctx = setup({ "pipelines/p.yaml": "steps:\n  - { id: a, kind: notify }\n" }, "p");
    expect(resolveBinding(ctx.registries, agent).tools.map((t) => t.id)).toEqual(["lint"]);
  });
});
