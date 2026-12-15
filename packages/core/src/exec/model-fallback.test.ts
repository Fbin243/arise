import { expect, test } from "bun:test";
import { FULL_RUNTIME_CAPS, type AgentRuntime } from "@arise/sdk/ports";
import { parseConfig } from "../config.js";
import { Lifecycle } from "../lifecycle.js";
import type { Agent } from "../registry/schemas/agent.js";
import { RuntimeRegistry } from "../runtime/registry.js";
import { Store } from "../store/index.js";
import { Telemetry } from "../telemetry/telemetry.js";
import type { EngineDeps } from "./deps.js";
import { attemptModels, resolveRuntimeOptions, withoutQuestions } from "./model-fallback.js";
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
    runtimeOptions: { opencode: { tools: {} } },
    guardrails: [],
    deliver: [],
    description: "",
    permissions: { workspace: "read", shell: [] },
    system: "",
    aliases: [],
    fallbackModels: ["second"],
    skills: [],
    mcps: [],
    enabled: true,
  };
  const fake: AgentRuntime = {
    id: "opencode",
    capabilities: FULL_RUNTIME_CAPS,
    async *start(req) {
      models.push(req.model);
      if (req.model === "first") {
        yield { type: "error", message: "insufficient quota" };
        yield { type: "done", runId: req.runId };
        return;
      }
      yield { type: "text", text: "ok" };
      yield { type: "result", runId: req.runId, sessionId: "s", text: "ok", status: "completed" };
      yield { type: "done", runId: req.runId };
    },
    async abort() {},
  };
  const d = {
    store,
    life,
    config: parseConfig(""),
    ports: { repo: { links: [] }, runtime: { async abort() {} } },
    runtimeRegistry: new RuntimeRegistry().register(fake),
    telemetry: Telemetry.silent(),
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

test("runtime options are selected by runtime without falling back to another runtime", () => {
  const opencode = { tools: { question: true }, maxQuestions: 5 };
  const custom = { enabled: false, limit: 0 };
  const runtimeOptions = { opencode, custom, invalid: ["option"] };
  expect(resolveRuntimeOptions({ runtime: "opencode", runtimeOptions })).toBe(opencode);
  expect(resolveRuntimeOptions({ runtime: "custom", runtimeOptions })).toBe(custom);
  expect(resolveRuntimeOptions({ runtime: "missing", runtimeOptions })).toBeUndefined();
  expect(resolveRuntimeOptions({ runtime: "invalid", runtimeOptions })).toBeUndefined();
});

test("withoutQuestions disables the question tool and leaves other options untouched", () => {
  expect(withoutQuestions({ tools: { question: true, shell: true }, maxQuestions: 3 })).toEqual({
    tools: { question: false, shell: true },
    maxQuestions: 3,
  });
  const plain = { tools: { shell: true } };
  expect(withoutQuestions(plain)).toBe(plain);
  expect(withoutQuestions(undefined)).toBeUndefined();
});
