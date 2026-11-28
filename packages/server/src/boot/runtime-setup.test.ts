import { expect, test } from "bun:test";
import { FULL_RUNTIME_CAPS, type AgentRuntime } from "@arise/sdk/ports";
import { collectAgentRun } from "@arise/core";
import { createRuntimeRegistry } from "./runtime-setup.js";

test("registers only the supplied OpenCode runtime and preserves its terminal result", async () => {
  const runtime: AgentRuntime = {
    id: "opencode",
    capabilities: FULL_RUNTIME_CAPS,
    async *start(req) {
      yield { type: "text", text: "progress" };
      yield { type: "result", runId: req.runId, sessionId: "session", text: "done", status: "completed" };
      yield { type: "done", runId: req.runId };
    },
    async abort() {},
  };
  const registry = createRuntimeRegistry(runtime);
  expect(registry.list()).toEqual([runtime]);
  const result = await collectAgentRun(registry.must("opencode"), {
    runId: "run",
    questId: "quest",
    directory: "/",
    agent: "agent",
    model: "provider/model",
    prompt: "hello",
    binding: { system: "", permissions: { workspace: "read" }, skills: [], tools: [], mcps: [] },
  });
  expect(result.text).toBe("done");
});
