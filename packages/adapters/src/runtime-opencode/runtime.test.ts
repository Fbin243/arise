import { expect, test } from "bun:test";
import { collectAgentRun } from "@arise/core";
import { createEventStream, FULL_RUNTIME_CAPS, type AgentStartRequest } from "@arise/sdk/ports";
import type { Host } from "../opencode-client.js";
import { createOpenCodeRuntime } from "./runtime.js";

const binding = { system: "", permissions: { workspace: "read" as const }, skills: [], tools: [], mcps: [] };

function fakeHost(outcome = "success"): Host {
  const empty = { async *[Symbol.asyncIterator]() {} };
  return {
    event: { subscribe: () => empty },
    sessions: {
      create: async () => ({ id: "ses-1" }),
      switchModel: async () => undefined,
      prompt: async () => undefined,
      wait: async () => undefined,
      get: async () => ({ tokens: { input: 2, output: 3, reasoning: 0 }, cost: 0.5, outcome }),
      context: async () => [{ type: "assistant", content: [{ type: "text", text: "hello from oc" }] }],
      list: async () => ({ data: [] }),
      interrupt: async () => undefined,
    },
    mcp: { add: async () => undefined },
    close: async () => undefined,
  } as unknown as Host;
}

const req: AgentStartRequest = {
  runId: "r1",
  questId: "q",
  directory: "/tmp",
  agent: "writer",
  model: "test/fake",
  prompt: "hi",
  binding,
};

test("maps a fake OpenCode session onto AgentEvent", async () => {
  const runtime = await createOpenCodeRuntime({ host: fakeHost() });
  expect(runtime.id).toBe("opencode");
  expect(runtime.capabilities).toEqual(FULL_RUNTIME_CAPS);
  const result = await collectAgentRun(runtime, req);
  expect(result).toMatchObject({ text: "hello from oc", sessionId: "ses-1", tokens: 5 });
  await runtime.abort("r1");
  await runtime.close();
});

test("failed OpenCode sessions become error events", async () => {
  const runtime = await createOpenCodeRuntime({ host: fakeHost("failed") });
  await expect(collectAgentRun(runtime, req)).rejects.toThrow("writer failed");
  await runtime.close();
});

test("yields live events before the run finishes", async () => {
  const live = createEventStream<{ type: string; created: number; data: { sessionID: string; text: string } }>();
  let release: () => void = () => undefined;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const host = {
    ...fakeHost(),
    event: { subscribe: () => live },
    sessions: {
      ...fakeHost().sessions,
      wait: () => waiting,
    },
  } as unknown as Host;
  const runtime = await createOpenCodeRuntime({ host });
  let sessionReady: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    sessionReady = resolve;
  });
  const iter = runtime.start({ ...req, onSession: sessionReady })[Symbol.asyncIterator]();
  await ready;
  live.emit({ type: "session.text.ended", created: 1, data: { sessionID: "ses-1", text: "live" } });
  live.close();
  const first = await iter.next();
  expect(first.value).toEqual({ type: "text", text: "live" });
  release();
  await runtime.close();
});
