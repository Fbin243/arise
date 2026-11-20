import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectAgentRun } from "@arise/core";
import { FULL_RUNTIME_CAPS, LLM_RUNTIME_CAPS, type AgentRuntime, type AgentStartRequest, type RuntimeCapabilities } from "@arise/sdk/ports";
import { createAcpRuntime } from "./runtime-acp.js";
import { createLlmRuntime } from "./runtime-llm.js";

const binding = { system: "", permissions: { workspace: "read" as const }, skills: [], tools: [], mcps: [] };

function req(prompt = "hello"): AgentStartRequest {
  return {
    runId: "run-1",
    questId: "q1",
    directory: mkdtempSync(join(tmpdir(), "arise-rt-")),
    agent: "a",
    model: "test/fake",
    prompt,
    binding,
  };
}

function memoryRuntime(): AgentRuntime {
  return {
    id: "memory",
    capabilities: FULL_RUNTIME_CAPS,
    async *start(request) {
      if (request.prompt === "fail") {
        yield { type: "error", message: "boom" };
        yield { type: "done", runId: request.runId };
        return;
      }
      yield { type: "text", text: "ok" };
      yield { type: "cost", usd: 0, tokens: 1 };
      yield { type: "done", runId: request.runId };
    },
    async abort() {},
  };
}

function expectCaps(caps: RuntimeCapabilities): void {
  expect(Object.keys(caps).sort()).toEqual(["abort", "conversation", "mcp", "structuredOutput", "tools"]);
}

function contract(name: string, create: () => AgentRuntime): void {
  describe(name, () => {
    test("declares capabilities and finishes with done", async () => {
      const runtime = create();
      expectCaps(runtime.capabilities);
      const result = await collectAgentRun(runtime, req());
      expect(result.text).toContain("ok");
      expect(result.sessionId.length).toBeGreaterThan(0);
      await runtime.abort("run-1");
    });
  });
}

contract("memory runtime", memoryRuntime);
contract("llm runtime", () => createLlmRuntime({ complete: async () => "ok" }));
contract("acp runtime", () =>
  createAcpRuntime({
    id: "echo",
    command: process.execPath,
    args: [join(import.meta.dir, "acp-fake-server.ts")],
    env: {},
    capabilities: { ...LLM_RUNTIME_CAPS, structuredOutput: false },
  }),
);
