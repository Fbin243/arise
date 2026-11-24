import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { caps, defineAction, outcome, z } from "@arise/sdk/plugin";
import { ActionRegistry } from "../actions/registry.js";
import { parseConfig } from "../config.js";
import { setup } from "../recovery/test-support.js";
import { PipelineSchema } from "../registry/schemas/pipeline.js";
import { disposeWorkdir, needsRepo, scratchRoot, startWorkdir } from "./workspace-setup.js";

const AGENT = PipelineSchema.parse({ id: "p", steps: [{ id: "a", uses: "agent", with: { agent: "worker" } }] });
const SCRIPT = PipelineSchema.parse({ id: "p", steps: [{ id: "a", uses: "script", with: { shell: "true" } }] });
const YAML = "steps:\n  - { id: a, uses: script, with: { shell: ok } }\n";

test("only actions that require the repo capability make a pipeline need one", () => {
  const actions = new ActionRegistry();
  actions.register(defineAction({ id: "demo.push", options: z.object({}), requires: [caps.repo], run: async () => outcome("success") }));
  actions.register(defineAction({ id: "demo.plain", options: z.object({}), run: async () => outcome("success") }));
  const of = (uses: string) => PipelineSchema.parse({ id: "p", steps: [{ id: "a", uses }] });
  expect(needsRepo(actions, of("demo.push"))).toBe(true);
  expect(needsRepo(actions, of("demo.plain"))).toBe(false);
  expect(needsRepo(actions, of("agent"))).toBe(false);
});

test("scratch directories live under the home, or the temp directory without one", () => {
  const t = setup({ pipelineYaml: YAML });
  const d = t.pipeline.engineDeps;
  expect(scratchRoot({ ...d, home: "/home" })).toBe("/home/workspaces");
  expect(scratchRoot({ ...d, home: null })).toContain("arise-workspaces");
});

test("a repo quest opens a repo workdir, a repo-less agent quest a scratch dir, otherwise nothing", async () => {
  const t = setup({ pipelineYaml: YAML });
  const d = { ...t.pipeline.engineDeps, home: "/home" };
  const repoStep = startWorkdir(d, t.questId, AGENT);
  expect(repoStep.kind).toBe("repo");
  if (repoStep.kind === "repo") expect(await repoStep.opened).toMatchObject({ dir: "/tmp/fake-worktree" });
  const bare = t.life.createQuest(null, "x", "p");
  expect(startWorkdir(d, bare, AGENT)).toEqual({ kind: "scratch", dir: `/home/workspaces/${bare}` });
  expect(startWorkdir(d, bare, SCRIPT)).toEqual({ kind: "none" });
  t.life.setWorkspace(bare, "/already");
  expect(startWorkdir(d, bare, AGENT)).toEqual({ kind: "none" });
});

test("disposing removes only the quest's own scratch directory and honours workspace.keep", async () => {
  const t = setup({ pipelineYaml: YAML });
  const base = t.pipeline.engineDeps;
  const foreign = t.life.createQuest(null, "own", "p");
  await base.ports.workdir.ensure(join(scratchRoot(base), "own"));
  t.life.setWorkspace(foreign, join(scratchRoot(base), "own"));
  await disposeWorkdir(base, foreign);
  expect(t.fake.scratch.removed).toEqual([]);
  const quest = t.life.createQuest(null, "x", "p");
  const path = join(scratchRoot(base), quest);
  await base.ports.workdir.ensure(path);
  t.life.setWorkspace(quest, path);
  await disposeWorkdir({ ...base, config: parseConfig("configVersion: 1\nworkspace:\n  keep: true\n") }, quest);
  expect(existsSync(path)).toBe(true);
  await disposeWorkdir(base, quest);
  expect(t.fake.scratch.removed).toEqual([path]);
  expect(existsSync(path)).toBe(false);
  await disposeWorkdir(base, t.questId);
  await disposeWorkdir(base, "missing");
});

test("a failing cleanup is recorded on the timeline instead of throwing", async () => {
  const t = setup({ pipelineYaml: YAML });
  const base = t.pipeline.engineDeps;
  const quest = t.life.createQuest(null, "x", "p");
  t.life.setWorkspace(quest, join(scratchRoot(base), quest));
  base.ports.workdir.remove = () => Promise.reject(new Error("busy"));
  await disposeWorkdir(base, quest);
  expect(t.store.questEvents.list(quest).at(-1)).toMatchObject({ kind: "workdir_cleanup_failed", detail: "busy" });
});
