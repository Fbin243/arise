import { expect, test } from "bun:test";
import { setup } from "../recovery/test-support.js";
import { hasRepo, questDir } from "./quest-dir.js";

const YAML = "steps:\n  - { id: a, uses: script, with: { shell: ok } }\n";

test("a quest works in its own directory, else its repo, else home or the process directory", () => {
  const t = setup({ pipelineYaml: YAML });
  const d = t.pipeline.engineDeps;
  expect(questDir(d, t.questId)).toBe("/repo");
  t.life.setWorkspace(t.questId, "/wt/q");
  expect(questDir(d, t.questId)).toBe("/wt/q");
  const bare = t.life.createQuest(null, "x", "p");
  expect(questDir(d, bare)).toBe(process.cwd());
  expect(questDir({ ...d, home: "/home" }, bare)).toBe("/home");
});

test("tells repo quests from repo-less ones", () => {
  const t = setup({ pipelineYaml: YAML });
  const d = t.pipeline.engineDeps;
  expect(hasRepo(d, t.questId)).toBe(true);
  expect(hasRepo(d, t.life.createQuest(null, "x", "p"))).toBe(false);
});
