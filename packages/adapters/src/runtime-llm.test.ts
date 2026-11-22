import { expect, test } from "bun:test";
import { collectAgentRun } from "@arise/core";
import { LLM_RUNTIME_CAPS, type AgentStartRequest } from "@arise/sdk/ports";
import { createLlmRuntime } from "./runtime-llm.js";

const binding = { system: "", permissions: { workspace: "read" as const }, skills: [], tools: [], mcps: [] };

const req: AgentStartRequest = {
  runId: "r1",
  questId: "q",
  directory: "/tmp",
  agent: "router",
  model: "test/fake",
  prompt: "classify this",
  binding,
};

test("streams conversation text from a fake completer", async () => {
  const runtime = createLlmRuntime({ complete: async () => "hello from llm" });
  expect(runtime.id).toBe("llm");
  expect(runtime.capabilities).toEqual(LLM_RUNTIME_CAPS);
  await expect(collectAgentRun(runtime, req)).resolves.toMatchObject({ text: "hello from llm", sessionId: "r1" });
});

test("serializes structured output from a fake object completer", async () => {
  const runtime = createLlmRuntime({
    complete: async () => "",
    completeObject: async () => ({ label: "docs" }),
  });
  const result = await collectAgentRun(runtime, { ...req, outputSchema: { type: "object", properties: { label: { type: "string" } } } });
  expect(JSON.parse(result.text)).toEqual({ label: "docs" });
});

test("emits an error event when no model can be resolved", async () => {
  const runtime = createLlmRuntime();
  await expect(collectAgentRun(runtime, req)).rejects.toThrow("cannot resolve model");
});

test("abort drops an in-flight run id", async () => {
  const runtime = createLlmRuntime({ complete: async () => "x" });
  await runtime.abort("missing");
  const result = await collectAgentRun(runtime, req);
  expect(result.text).toBe("x");
});
