import { expect, test } from "bun:test";
import { FULL_RUNTIME_CAPS, type AgentRuntime, type AgentStartRequest } from "@arise/sdk/ports";
import { collectAgentRun, startRequestOf } from "./collect.js";

const binding = { system: "", permissions: { workspace: "read" as const }, skills: [], tools: [], mcps: [] };

const base: AgentStartRequest = {
  runId: "r1",
  questId: "q",
  directory: "/tmp",
  agent: "a",
  model: "p/m",
  prompt: "hi",
  binding,
};

function runtime(events: AgentRuntime["start"]): AgentRuntime {
  return { id: "t", capabilities: FULL_RUNTIME_CAPS, start: events, async abort() {} };
}

test("folds text, cost, needs_input and done into a run result", async () => {
  const rt = runtime(async function* () {
    yield { type: "text" as const, text: "ask " };
    yield { type: "text" as const, text: "me" };
    yield { type: "tool_call" as const, id: "1", name: "x", input: {} };
    yield { type: "tool_result" as const, id: "1", name: "x", output: "ok", ok: true };
    yield { type: "cost" as const, usd: 0.2, tokens: 9 };
    yield { type: "needs_input" as const, question: "what?" };
    yield { type: "result", runId: "r1", sessionId: "ses", text: "ask me", status: "needs_input" };
    yield { type: "done" as const, runId: "r1" };
  });
  await expect(collectAgentRun(rt, base)).resolves.toEqual({
    sessionId: "ses",
    text: "ask me",
    costUsd: 0.2,
    tokens: 9,
    needsInput: true,
    model: "p/m",
  });
});

test("throws when the stream emits an error event", async () => {
  const rt = runtime(async function* () {
    yield { type: "error" as const, message: "quota" };
    yield { type: "done" as const, runId: "r1" };
  });
  await expect(collectAgentRun(rt, base)).rejects.toThrow("quota");
});

test("builds a start request from run args", () => {
  expect(
    startRequestOf(
      {
        questId: "q",
        directory: "/d",
        agent: "a",
        model: "p/m",
        prompt: "hi",
        binding,
        sessionId: "s",
        step: "plan",
        outputSchema: { type: "object" },
        runtimeOptions: { k: 1 },
      },
      "run",
    ),
  ).toMatchObject({ runId: "run", sessionId: "s", step: "plan", outputSchema: { type: "object" } });
});

test("carries attached files into the start request only when present", () => {
  const files = [{ name: "a.png", mime: "image/png", path: "/files/a.png" }];
  const args = { questId: "q", directory: "/d", agent: "a", model: "p/m", prompt: "hi", binding };
  expect(startRequestOf({ ...args, files }, "run").files).toEqual(files);
  expect("files" in startRequestOf(args, "run")).toBe(false);
});
