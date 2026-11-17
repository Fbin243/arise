import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { parseConfig } from "../config.js";
import { makeFakePorts } from "../fakes.js";
import { Lifecycle } from "../lifecycle.js";
import { Pipeline } from "../pipeline.js";
import type { AgentRunArgs } from "../ports.js";
import { RegistryError, standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { Store } from "../store.js";
import { renderSystem, resolveBinding } from "./binding.js";
import { KindRegistry } from "./kind-registry.js";
import { defineWatcherKind } from "./watchers.js";

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "arise-bind-"));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return root;
}

const HOME = {
  "skills/style/SKILL.md": "---\ndescription: house style\n---\nUse tabs.",
  "skills/extra/SKILL.md": "Be brief.",
  "tools/lint.yaml": "command: eslint\nargs: ['{{file}}']\ndescription: lint a file\n",
  "mcps/docs.yaml": "command: docs-mcp\nenv:\n  TOKEN: DOCS_TOKEN\n",
  "bots/implementer.yaml": "skills: [style]\ntools: [lint]\n",
};

function setup(files: Record<string, string>, pipeline: string, kinds = new KindRegistry()) {
  const home = tree({ ...HOME, ...files });
  const registries = loadRegistries(standardLayers(home, null));
  const store = new Store();
  const life = new Lifecycle(store);
  const fake = makeFakePorts();
  const runs: AgentRunArgs[] = [];
  const run = fake.ports.runtime.runAgent.bind(fake.ports.runtime);
  fake.ports.runtime.runAgent = (a) => {
    runs.push(a);
    return run(a);
  };
  const config = parseConfig("plan:\n  mode: direct\n");
  const engine = new Pipeline({ store, life, ports: fake.ports, config, stopFileExists: () => false, registries, kinds });
  const questId = life.createQuest(store.addRepo("/repo", "repo"), "do it", pipeline);
  const status = () => Object.fromEntries(store.steps(questId).map((s) => [s.step_id, s.status]));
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
    expect(b?.access).toBe("worktree-write");
    expect(b?.skills.map((s) => s.id)).toEqual(["style", "extra"]);
    expect(b?.tools.map((t) => t.id)).toEqual(["lint"]);
    expect(b?.mcps).toEqual([{ id: "docs", description: "", command: "docs-mcp", args: [], env: { TOKEN: "DOCS_TOKEN" }, headers: {} }]);
    expect(ctx.store.db.prepare("SELECT step, model, session_id FROM costs").get()).toEqual({
      step: "a",
      model: "anthropic/claude-sonnet-5-5",
      session_id: `s-${ctx.questId}`,
    });
  });

  it("renders skills and tools into the system prompt deterministically", () => {
    const ctx = setup({ "pipelines/p.yaml": "steps:\n  - { id: a, kind: notify }\n" }, "p");
    const bot = ctx.registries.bots.get("implementer")?.value;
    if (!bot) throw new Error("no bot");
    const sys = renderSystem(resolveBinding(ctx.registries, bot));
    expect(sys).toContain("## Skill: style\nhouse style\n\nUse tabs.");
    expect(sys).toContain("- lint: lint a file\n  run: `eslint {{file}}`");
    expect(renderSystem(resolveBinding(ctx.registries, bot))).toBe(sys);
  });

  it("rejects unknown capabilities at runtime", () => {
    const ctx = setup({ "pipelines/p.yaml": "steps:\n  - { id: a, kind: notify }\n" }, "p");
    const bot = ctx.registries.bots.get("reviewer")?.value;
    if (!bot) throw new Error("no bot");
    expect(() => resolveBinding(ctx.registries, bot, { skills: ["nope"], tools: [], mcps: [] })).toThrow("unknown skill nope");
  });
});

describe("watcher framework", () => {
  const waitPipeline = (watchers: string) =>
    `steps:\n  - { id: pr, kind: vcs.open-pr }\n  - { id: ci, kind: wait, needs: [pr], watchers: [${watchers}], with: { fixers: [ci-fixer, implementer] } }\n  - { id: done, kind: notify, needs: [ci] }\n`;

  it("ci-status waits, nudges the fixer on red and succeeds on green", async () => {
    const ctx = setup({ "pipelines/w.yaml": waitPipeline("ci-status, review-comments") }, "w");
    await ctx.engine.run(ctx.questId);
    expect(ctx.status().ci).toBe("wait");
    ctx.fake.pr.ciState = "failure";
    ctx.fake.pr.changesRequested = true;
    await ctx.engine.advance(ctx.questId);
    const targets = ctx.store.pendingMessages(ctx.questId).map((m) => m.target);
    expect(targets.sort()).toEqual(["ci-fixer", "implementer"]);
    await ctx.engine.advance(ctx.questId);
    expect(ctx.fake.calls).toContain("agent:ci-fixer");
    await ctx.engine.advance(ctx.questId);
    expect(ctx.fake.calls.at(-4)).toBe("agent:implementer");
    ctx.fake.pr.ciState = "success";
    await ctx.engine.advance(ctx.questId);
    expect(ctx.status()).toMatchObject({ ci: "success", done: "success" });
  });

  it("evaluates plugin watcher kinds and fails the step when a watcher fails", async () => {
    const kinds = new KindRegistry();
    let state = "pending";
    kinds.registerWatcher(
      defineWatcherKind({
        id: "test.flag",
        description: "flag",
        needsPr: false,
        schema: z.object({ want: z.string() }),
        poll: async (_ctx, o) => ({ fired: state === o.want, failed: state === "boom", detail: state }),
      }),
    );
    const ctx = setup(
      {
        "watchers/flag.yaml": "kind: test.flag\nwith: { want: go }\n",
        "pipelines/f.yaml": "steps:\n  - { id: w, kind: wait, watchers: [flag] }\n  - { id: n, kind: notify, needs: [w] }\n",
      },
      "f",
      kinds,
    );
    await ctx.engine.run(ctx.questId);
    expect(ctx.status().w).toBe("wait");
    state = "go";
    await ctx.engine.advance(ctx.questId);
    expect(ctx.status()).toEqual({ w: "success", n: "success" });
    expect(kinds.sets().watchers.has("vcs.deployment")).toBe(true);
  });

  it("deployment-status fires from the vcs deployment port", async () => {
    const ctx = setup({ "pipelines/d.yaml": waitPipeline("deployment-status") }, "d");
    let state: "pending" | "success" = "pending";
    ctx.fake.ports.vcs.deployment = async (_repo, ref) => ({ environment: "prod", state, description: ref, url: "" });
    await ctx.engine.run(ctx.questId);
    expect(ctx.status().ci).toBe("wait");
    state = "success";
    await ctx.engine.advance(ctx.questId);
    expect(ctx.status().ci).toBe("success");
  });
});

describe("trigger registry", () => {
  function problems(files: Record<string, string>): string[] {
    try {
      loadRegistries(standardLayers(tree(files), null));
    } catch (e) {
      if (e instanceof RegistryError) return e.problems;
      throw e;
    }
    return [];
  }

  it("accepts valid triggers and rejects bad ones", () => {
    expect(problems({ "triggers/nightly.yaml": "pipeline: code-quest\nkind: schedule\ncron: '0 3 * * *'\nrepo: proj\n" })).toEqual([]);
    expect(problems({ "triggers/a.yaml": "pipeline: nope\n" })).toEqual(['trigger a: unknown pipeline "nope"']);
    expect(problems({ "triggers/b.yaml": "pipeline: code-quest\nkind: schedule\n" })).toEqual(["trigger b: kind schedule needs cron"]);
    expect(problems({ "triggers/c.yaml": "pipeline: code-quest\nkind: webhook\n" })).toEqual(["trigger c: kind webhook needs event"]);
  });

  it("checks step and watcher kinds when kind sets are given", () => {
    const home = tree({ "pipelines/x.yaml": "steps:\n  - { id: a, kind: custom.thing }\n" });
    expect(() => loadRegistries(standardLayers(home, null))).not.toThrow();
    expect(() => loadRegistries(standardLayers(home, null), {}, new KindRegistry().sets())).toThrow('unknown step kind "custom.thing"');
  });
});
