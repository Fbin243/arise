import { expect, test } from "bun:test";
import { FULL_RUNTIME_CAPS, type AgentEvent, type AgentRuntime, type AgentStartRequest } from "@arise/sdk/ports";
import { observeChatRuntime } from "./chat-activity.js";

test("observes actual runtime phases without altering requests, events or aborts", async () => {
  const events: AgentEvent[] = [
    { type: "tool_call", id: "call", name: "registry_validate", input: {} },
    { type: "tool_result", id: "call", name: "registry_validate", output: "private output", ok: true },
    { type: "text", text: "private answer" },
    { type: "cost", usd: 1, tokens: 10 },
    { type: "needs_input", question: "private question" },
    { type: "error", message: "private failure" },
    { type: "result", runId: "run", sessionId: "session", text: "private answer", status: "completed" },
    { type: "done", runId: "run" },
  ];
  const requests: AgentStartRequest[] = [];
  const aborted: string[] = [];
  const runtime: AgentRuntime = {
    id: "fixture",
    capabilities: FULL_RUNTIME_CAPS,
    async *start(input) {
      requests.push(input);
      yield* events;
    },
    abort: (id) => {
      aborted.push(id);
      return Promise.resolve();
    },
  };
  const steps: string[] = [];
  const observed = observeChatRuntime(runtime, (step) => steps.push(step));
  const request: AgentStartRequest = {
    runId: "run",
    questId: "chat",
    directory: ".",
    agent: "arise",
    model: "fixture",
    prompt: "private",
    binding: { system: "", permissions: { workspace: "read" }, skills: [], tools: [], mcps: [] },
  };
  const received: AgentEvent[] = [];
  for await (const event of observed.start(request)) received.push(event);
  await observed.abort("session");
  expect(observed.id).toBe("fixture");
  expect(observed.capabilities).toBe(FULL_RUNTIME_CAPS);
  expect(requests).toEqual([request]);
  expect(received).toEqual(events);
  expect(aborted).toEqual(["session"]);
  expect(steps).toEqual(["Tool · registry_validate", "Agent running", "Responding", "Waiting for input", "Error", "Finishing"]);
});
