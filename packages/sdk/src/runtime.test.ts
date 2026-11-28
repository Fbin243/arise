import { expect, test } from "bun:test";
import { FULL_RUNTIME_CAPS, type AgentEvent, type AgentRuntime } from "./runtime.js";

const binding = { system: "", permissions: { workspace: "read" as const }, skills: [], tools: [], mcps: [] };

function fakeRuntime(): AgentRuntime {
  const runs = new Map<string, boolean>();
  return {
    id: "fake",
    capabilities: FULL_RUNTIME_CAPS,
    async *start(req) {
      runs.set(req.runId, true);
      yield { type: "text", text: "hello" };
      yield { type: "cost", usd: 0.01, tokens: 4 };
      yield { type: "result", runId: req.runId, sessionId: "session", text: "final", status: "completed" };
      yield { type: "done", runId: req.runId };
    },
    async abort(runId) {
      runs.delete(runId);
    },
  };
}

test("a runtime yields text, cost and done", async () => {
  const runtime = fakeRuntime();
  const events: AgentEvent[] = [];
  for await (const event of runtime.start({
    runId: "r1",
    questId: "q",
    directory: "/tmp",
    agent: "a",
    model: "p/m",
    prompt: "hi",
    binding,
  })) {
    events.push(event);
  }
  expect(events).toEqual([
    { type: "text", text: "hello" },
    { type: "cost", usd: 0.01, tokens: 4 },
    { type: "result", runId: "r1", sessionId: "session", text: "final", status: "completed" },
    { type: "done", runId: "r1" },
  ]);
  expect(runtime.capabilities.abort).toBe(true);
  await runtime.abort("r1");
});

test("full capabilities describe the supported runtime contract", () => {
  expect(FULL_RUNTIME_CAPS).toEqual({
    structuredOutput: true,
    tools: true,
    mcp: true,
    conversation: true,
    abort: true,
  });
});
