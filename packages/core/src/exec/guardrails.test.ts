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
import { join } from "node:path";
import { makeFakePorts } from "../__tests__/fakes.js";
import { QuestExecutor } from "../quest-executor.js";

test("loads a guardrail script decision and rejects unknown ids", async () => {
  const home = tree({ "config.yaml": "configVersion: 1\n", "guardrails/ok.yaml": "run: ok.py\non:\n  - beforeStep\n" });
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
  d.config = parseConfig("guardrails: [invalid/id]\n");
  await expect(applyGuardrails({ d, questId, stepId: "a", point: "beforeStep", input: {} })).rejects.toThrow(
    "invalid guardrail id invalid/id",
  );
});

test("an injected file resolver accepts qualified ids and preserves the definition script root", async () => {
  const root = tree({ "config.yaml": "configVersion: 1\n", "guardrails/ok.yaml": "run: scripts/ok.py\non:\n  - beforeStep\n" });
  const store = new Store();
  const life = new Lifecycle(store);
  const fake = makeFakePorts();
  const seen: string[] = [];
  const calls: string[][] = [];
  let timedOut = false;
  const engine = new QuestExecutor({
    store,
    life,
    config: parseConfig("guardrails: [owner/name:ok]\n"),
    ports: {
      ...fake.ports,
      script: {
        async run(args) {
          seen.push(args.path);
          if (timedOut) return { exitCode: null, stdout: "", stderr: "private script output", timedOut: true, truncated: false };
          return { exitCode: 0, stdout: '{"decision":"allow"}', stderr: "", timedOut: false, truncated: false };
        },
      },
    },
    runtimeRegistry: fake.runtimeRegistry,
    stopFileExists: () => false,
    guardrailFile: (questId, id) => {
      calls.push([questId, id]);
      return id === "owner/name:ok" ? join(root, "guardrails/ok.yaml") : undefined;
    },
  });
  try {
    const questId = life.createQuest(null, "do it", "p");
    const d = engine.engineDeps;
    const input = { text: "x" };
    expect(await applyGuardrails({ d, questId, stepId: "a", point: "beforeStep", input })).toEqual({ input, retry: undefined });
    expect(calls).toEqual([[questId, "owner/name:ok"]]);
    expect(seen).toEqual([join(root, "scripts/ok.py")]);
    timedOut = true;
    const failure = "guardrail owner/name:ok: timed out after 300s";
    await expect(applyGuardrails({ d, questId, stepId: "a", point: "beforeStep", input })).rejects.toEqual(new ConfigError(failure));
    d.config = parseConfig("guardrails: [owner/name:missing]\n");
    await expect(applyGuardrails({ d, questId, stepId: "a", point: "beforeStep", input })).rejects.toThrow(
      "unknown guardrail owner/name:missing",
    );
  } finally {
    store.close();
  }
});

test("a blocking decision is counted per guardrail and point and logged as a warning", async () => {
  const home = tree({ "config.yaml": "configVersion: 1\n", "guardrails/pii.yaml": "run: pii.py\non:\n  - beforeAgent\n" });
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
