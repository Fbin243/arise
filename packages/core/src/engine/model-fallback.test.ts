import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { Lifecycle } from "../lifecycle.js";
import type { Agent } from "../registry/schemas.js";
import { Store } from "../store/index.js";
import type { EngineDeps } from "./deps.js";
import { attemptModels } from "./model-fallback.js";
import { StepRuns } from "./step-runs.js";

test("falls back to the next model after a quota error", async () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  life.setWorkspace(questId, "/wt");
  const models: string[] = [];
  const agent: Agent = {
    id: "w",
    role: "",
    model: "first",
    runtime: "opencode",
    runtimeOptions: { opencode: { tools: [] } },
    guardrails: [],
    deliver: [],
    description: "",
    permissions: { workspace: "read" },
    system: "",
    aliases: [],
    fallbackModels: ["second"],
    skills: [],
    mcps: [],
    enabled: true,
  };
  const d = {
    store,
    life,
    config: parseConfig(""),
    ports: {
      repo: { links: [] },
      runtime: {
        runAgent: async (a: { model: string }) => {
          models.push(a.model);
          if (a.model === "first") throw new Error("insufficient quota");
          return { sessionId: "s", text: "ok", costUsd: 0, tokens: 0 };
        },
      },
    },
  } as unknown as EngineDeps;
  const result = await attemptModels(d, agent, {
    questId,
    stepId: "a",
    prompt: "hi",
    sessionId: undefined,
    checkpoint: undefined,
    binding: { system: "", permissions: { workspace: "read" }, skills: [], tools: [], mcps: [] },
    run: new StepRuns().begin(questId, "a"),
  });
  expect(models).toEqual(["first", "second"]);
  expect(result.used).toBe("second");
});
