import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { ConfigError, PolicyError } from "../fsm/errors.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import { Telemetry } from "../telemetry/telemetry.js";
import { captureTelemetry } from "../telemetry/test-support.js";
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
    telemetry: Telemetry.silent(),
  } as unknown as EngineDeps;
  const allowed = await applyGuardrails({ d, questId, stepId: "a", point: "beforeStep", input: { text: "x" } });
  expect(allowed.retry).toBeUndefined();
  expect(allowed.input).toEqual({ text: "x" });
  d.config = parseConfig("guardrails: [missing]\n");
  await expect(applyGuardrails({ d, questId, stepId: "a", point: "beforeStep", input: {} })).rejects.toBeInstanceOf(ConfigError);
});

test("a blocking decision is counted per guardrail and point and logged as a warning", async () => {
  const home = tree({ "guardrails/pii.yaml": "points: [beforeAgent]\nrun: pii.py\n" });
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const cap = captureTelemetry();
  const d = {
    store,
    life,
    home,
    config: parseConfig("guardrails: [pii]\n"),
    pipelines: new Map(),
    runs: new StepRuns(),
    ports: {
      script: {
        run: async () => ({
          exitCode: 0,
          stdout: '{"decision":"block","reason":"ssn found"}',
          stderr: "",
          timedOut: false,
          truncated: false,
        }),
      },
    },
    env: () => undefined,
    telemetry: cap.telemetry,
  } as unknown as EngineDeps;
  await expect(applyGuardrails({ d, questId, stepId: "a", point: "beforeAgent", input: { text: "x" } })).rejects.toBeInstanceOf(
    PolicyError,
  );
  const family = cap.telemetry.metrics.snapshot().find((f) => f.name === "arise_guardrail_blocks_total");
  expect(family?.samples).toEqual([{ name: "arise_guardrail_blocks_total", labels: { guardrail: "pii", point: "beforeAgent" }, value: 1 }]);
  expect(cap.lines[0]).toMatchObject({ level: "warn", message: "guardrail blocked", fields: { reason: "ssn found" } });
});
