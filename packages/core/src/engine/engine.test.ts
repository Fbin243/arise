import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { parseConfig } from "../config.js";
import { makeFakePorts } from "../fakes.js";
import { Lifecycle } from "../lifecycle.js";
import { Pipeline, ancestorsOf, dependentsOf } from "../pipeline.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { Store } from "../store.js";

function setup(pipeline: string, yaml: string, opts: Parameters<typeof makeFakePorts>[0] = {}) {
  const home = mkdtempSync(join(tmpdir(), "arise-eng-"));
  mkdirSync(join(home, "pipelines"));
  writeFileSync(join(home, "pipelines", `${pipeline}.yaml`), yaml);
  const registries = loadRegistries(standardLayers(home, null));
  const store = new Store();
  const life = new Lifecycle(store);
  const fake = makeFakePorts(opts);
  let inFlight = 0;
  let peak = 0;
  const run = fake.ports.runtime.runAgent.bind(fake.ports.runtime);
  fake.ports.runtime.runAgent = async (a) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setImmediate(r));
    inFlight--;
    return run(a);
  };
  const config = parseConfig("plan:\n  mode: direct\n");
  const engine = new Pipeline({ store, life, ports: fake.ports, config, stopFileExists: () => false, registries });
  const questId = life.createQuest(store.addRepo("/repo", "repo"), "do it", pipeline);
  const status = () => Object.fromEntries(store.steps(questId).map((s) => [s.step_id, s.status]));
  return { store, life, fake, engine, questId, status, peak: () => peak };
}

describe("dag engine", () => {
  it("runs ready read-only steps in parallel", async () => {
    const ctx = setup(
      "fan",
      [
        "steps:",
        "  - { id: a, kind: agent, bot: researcher, prompt: look }",
        "  - { id: b, kind: agent, bot: reviewer, prompt: judge }",
        "  - { id: c, kind: agent, bot: implementer, needs: [a, b], prompt: 'build {{title}}' }",
      ].join("\n"),
    );
    await ctx.engine.run(ctx.questId);
    expect(ctx.status()).toEqual({ a: "success", b: "success", c: "success" });
    expect(ctx.peak()).toBe(2);
    expect(ctx.fake.prompts.at(-1)).toEqual({ agent: "implementer", prompt: "build do it" });
  });

  it("never runs worktree-write steps together", async () => {
    const ctx = setup(
      "writers",
      [
        "steps:",
        "  - { id: a, kind: agent, bot: implementer, prompt: one }",
        "  - { id: b, kind: agent, bot: ci-fixer, prompt: two }",
      ].join("\n"),
    );
    await ctx.engine.run(ctx.questId);
    expect(ctx.status()).toEqual({ a: "success", b: "success" });
    expect(ctx.peak()).toBe(1);
  });

  it("loops back through goto and blocks a failure without a rule", async () => {
    const ctx = setup(
      "loop",
      [
        "steps:",
        "  - { id: build, kind: agent, bot: implementer, prompt: build }",
        "  - id: check",
        "    kind: verify",
        "    needs: [build]",
        "    on: { fail: { goto: build, prompt: 'fix {{detail}}' } }",
        "  - { id: lint, kind: shell, needs: [check], with: { run: 'lint {{branch}}' } }",
      ].join("\n"),
      { verifyResults: [false, true, false] },
    );
    await ctx.engine.run(ctx.questId);
    expect(ctx.fake.prompts.map((p) => p.prompt)).toEqual(["build", "fix tests failed"]);
    expect(ctx.status()).toEqual({ build: "success", check: "success", lint: "fail" });
    expect(ctx.store.mustQuest(ctx.questId).needs_human_reason).toBe("lint fail: tests failed");
  });

  it("parks on an approval gate until approved", async () => {
    const ctx = setup(
      "gated",
      [
        "steps:",
        "  - { id: gate, kind: approval, with: { text: 'ship {{title}}?' } }",
        "  - { id: tell, kind: notify, needs: [gate], with: { text: done } }",
      ].join("\n"),
    );
    await ctx.engine.run(ctx.questId);
    expect(ctx.status()).toEqual({ gate: "wait", tell: "pending" });
    expect(ctx.engine.awaitingApproval(ctx.questId)).toBe(true);
    await ctx.engine.advance(ctx.questId);
    expect(ctx.status().gate).toBe("wait");
    await ctx.engine.approveMerge(ctx.questId);
    expect(ctx.status()).toEqual({ gate: "success", tell: "success" });
    expect(ctx.fake.notes.map((n) => n.text)).toEqual(["ship do it?", "done"]);
  });

  it("advances legacy quests that opened a PR before step tracking", async () => {
    const ctx = setup("noop", "steps:\n  - { id: a, kind: notify }\n");
    const store = ctx.store;
    const questId = ctx.life.createQuest(store.mustQuest(ctx.questId).repo_id, "legacy");
    ctx.life.setWorkspace(questId, "/tmp/fake-worktree");
    ctx.life.recordVerify(questId, true, "ok");
    ctx.life.recordPr(questId, { ...ctx.fake.pr, ciState: "pending" });
    ctx.fake.pr.ciState = "success";
    await ctx.engine.advance(questId);
    expect(store.mustQuest(questId).needs_human_reason).toBe(null);
    expect(store.mustQuest(questId).merged).toBe(1);
    expect(Object.fromEntries(store.steps(questId).map((s) => [s.step_id, s.status]))).toMatchObject({
      plan: "success",
      ci: "success",
      merge: "success",
    });
  });

  it("computes ancestors and dependents", () => {
    const def = {
      id: "x",
      description: "",
      enabled: true,
      steps: ["a", "b", "c", "d"].map((id, i) => ({
        id,
        kind: "notify" as const,
        needs: i === 0 ? [] : [["a", "b", "c", "d"][i - 1] ?? ""],
        prompt: "",
        resume: false,
        skills: [],
        tools: [],
        mcps: [],
        watchers: [],
        with: {},
        on: {},
      })),
    };
    expect(dependentsOf(def, "b")).toEqual(["b", "c", "d"]);
    expect(ancestorsOf(def, "c").sort()).toEqual(["a", "b"]);
  });
});
