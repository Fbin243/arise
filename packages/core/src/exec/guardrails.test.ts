import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { ConfigError } from "../fsm/errors.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import { tree } from "../test-support.js";
import type { EngineDeps } from "./deps.js";
import { applyGuardrails } from "./guardrails.js";
import { StepRuns } from "./step-runs.js";

test("loads a guardrail script decision and rejects unknown ids", async () => {
  const home = tree({ "guardrails/ok.yaml": "points: [beforeStep]\nrun: ok.py\n" });
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const d = {
    store,
    life,
    home,
    config: parseConfig("guardrails: [ok]\n"),
    pipelines: new Map(),
    runs: new StepRuns(),
    ports: {
      script: { run: async () => ({ exitCode: 0, stdout: '{"decision":"allow"}', stderr: "", timedOut: false, truncated: false }) },
    },
    env: () => undefined,
  } as unknown as EngineDeps;
  const allowed = await applyGuardrails({ d, questId, stepId: "a", point: "beforeStep", input: { text: "x" } });
  expect(allowed.retry).toBeUndefined();
  expect(allowed.input).toEqual({ text: "x" });
  d.config = parseConfig("guardrails: [missing]\n");
  await expect(applyGuardrails({ d, questId, stepId: "a", point: "beforeStep", input: {} })).rejects.toBeInstanceOf(ConfigError);
});
