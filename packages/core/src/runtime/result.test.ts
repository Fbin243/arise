import { expect, test } from "bun:test";
import { FULL_RUNTIME_CAPS, type AgentEvent, type AgentRuntime, type AgentStartRequest } from "@arise/sdk/ports";
import { collectAgentRun } from "./collect.js";

const request: AgentStartRequest = {
  runId: "run",
  questId: "q",
  directory: "/work",
  agent: "a",
  model: "test/model",
  prompt: "task",
  binding: { system: "", permissions: { workspace: "read" }, skills: [], tools: [], mcps: [] },
};

function runtime(events: AgentEvent[]): AgentRuntime {
  return {
    id: "test",
    capabilities: FULL_RUNTIME_CAPS,
    async *start() {
      yield* events;
    },
    async abort() {},
  };
}

test("only a terminal result supplies output, never progress or tool text", async () => {
  const rt = runtime([
    { type: "text", text: "I’m checking the source." },
    { type: "tool_result", id: "tool", name: "shell", output: '{"approved":true}', ok: true },
    { type: "result", runId: "run", sessionId: "session", text: '{"approved":false}', status: "completed" },
    { type: "cost", usd: 1, tokens: 10 },
    { type: "done", runId: "run" },
  ]);
  const result = await collectAgentRun(rt, {
    ...request,
    outputSchema: { type: "object", properties: { approved: { type: "boolean" } }, required: ["approved"], additionalProperties: false },
  });
  expect(result).toMatchObject({ text: '{"approved":false}', output: { approved: false }, costUsd: 1, sessionId: "session" });
});

test("missing, duplicate, foreign and interrupted terminal results fail closed", async () => {
  const result: AgentEvent = { type: "result", runId: "run", sessionId: "s", text: "final", status: "completed" };
  for (const events of [
    [{ type: "text" as const, text: "progress" }],
    [result],
    [result, result, { type: "done" as const, runId: "run" }],
    [
      { ...result, runId: "other" },
      { type: "done" as const, runId: "run" },
    ],
    [result, { type: "done" as const, runId: "other" }],
    [result, { type: "error" as const, message: "interrupted" }, { type: "done" as const, runId: "run" }],
  ]) {
    await expect(collectAgentRun(runtime(events), request)).rejects.toThrow();
  }
});

test("invalid schemas fail before starting a runtime and present invalid output is never repaired", async () => {
  let starts = 0;
  const rt: AgentRuntime = {
    ...runtime([]),
    async *start() {
      starts += 1;
      yield { type: "result", runId: "run", sessionId: "s", text: 'Explanation {"approved":true}', status: "completed" };
      yield { type: "done", runId: "run" };
    },
  };
  await expect(collectAgentRun(rt, { ...request, outputSchema: { type: "array" } })).rejects.toThrow();
  expect(starts).toBe(0);
  await expect(collectAgentRun(rt, { ...request, outputSchema: { type: "object" } })).rejects.toThrow("structured");
  expect(starts).toBe(1);
});

test("a pending human result is not parsed as a completed structured decision", async () => {
  const rt = runtime([
    { type: "result", runId: "run", sessionId: "s", text: "A question", status: "needs_input" },
    { type: "done", runId: "run" },
  ]);
  expect(await collectAgentRun(rt, { ...request, outputSchema: { type: "object" } })).toMatchObject({
    text: "A question",
    needsInput: true,
  });
});

test("terminal session identity and completion boundaries are required", async () => {
  const result: AgentEvent = { type: "result", runId: "run", sessionId: "s", text: "final", status: "completed" };
  await expect(collectAgentRun(runtime([result, { type: "done", runId: "run" }]), { ...request, sessionId: "different" })).rejects.toThrow(
    "different session",
  );
  await expect(
    collectAgentRun(
      runtime([
        { ...result, sessionId: "" },
        { type: "done", runId: "run" },
      ]),
      request,
    ),
  ).rejects.toThrow("terminal");
  await expect(collectAgentRun(runtime([result, { type: "done", runId: "run" }, { type: "text", text: "late" }]), request)).rejects.toThrow(
    "after completion",
  );
});
