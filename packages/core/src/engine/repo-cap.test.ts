import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import type { EngineDeps } from "./deps.js";
import { repoCap, shellCap } from "./repo-cap.js";
import { StepRuns } from "./step-runs.js";
import { StepSchema } from "../registry/schemas.js";

test("repo and shell capabilities use the quest worktree", async () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  life.setWorkspace(questId, "/wt");
  const commits: string[] = [];
  const d = {
    store,
    life,
    config: parseConfig(""),
    ports: {
      workspace: {
        commitAll: async (_dir: string, message: string) => {
          commits.push(message);
          return true;
        },
        diffText: async () => "diff",
        headSha: async () => "abc",
        commitsAhead: async () => 1,
        rebase: async () => ({ ok: true, conflict: false }),
        push: async () => undefined,
      },
      shell: { run: async () => ({ ok: true, summary: "ok", results: [] }) },
    },
  } as unknown as EngineDeps;
  const scope = {
    d,
    questId,
    step: StepSchema.parse({ id: "a", uses: "agent" }),
    input: undefined,
    entering: true,
    run: new StepRuns().begin(questId, "a"),
    source: "quest:q",
  };
  const repo = repoCap(scope);
  expect(repo.dir()).toBe("/wt");
  expect(repo.path()).toBe("/repo");
  expect(await repo.commit("msg")).toBe(true);
  expect(commits).toEqual(["msg"]);
  expect(await repo.headSha()).toBe("abc");
  expect((await shellCap(scope).run([{ name: "t", run: "true", serial: true }])).ok).toBe(true);
});
