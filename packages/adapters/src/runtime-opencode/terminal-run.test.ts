import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { collectAgentRun } from "@arise/core";
import { createEventStream, type AgentStartRequest } from "@arise/sdk/ports";
import type { Host } from "../opencode-client.js";
import { createOpenCodeRuntime } from "./runtime.js";

const request: AgentStartRequest = {
  runId: "run",
  questId: "q",
  directory: "/work",
  agent: "reviewer",
  model: "test/model",
  prompt: "review",
  binding: { system: "", permissions: { workspace: "read" }, skills: [], tools: [], mcps: [] },
  outputSchema: { type: "object", properties: { approved: { type: "boolean" } }, required: ["approved"], additionalProperties: false },
};

function hostOf() {
  const client = OpenCode.make({ baseUrl: "http://unused.test" });
  const host: Host = { ...client, sessions: client.session, close: async () => undefined };
  const events = createEventStream<{
    type: string;
    created: number;
    data: { sessionID: string; text: string };
  }>();
  let release: () => void = () => undefined;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  Object.assign(host.event, { subscribe: () => events });
  Object.assign(host.sessions, {
    create: async () => ({ id: "session" }),
    switchModel: async () => undefined,
    switchAgent: async () => undefined,
    update: async () => undefined,
    prompt: async () => ({ id: "current" }),
    wait: () => waiting,
    get: async () => ({ outcome: "succeeded", cost: 1, tokens: { input: 2, output: 3, reasoning: 0 } }),
    context: async () => [
      {
        id: "old",
        type: "assistant",
        finish: "stop",
        time: { created: 0, completed: 1 },
        content: [{ type: "text", text: '{"approved":true}' }],
      },
      { id: "current", type: "user", content: [] },
      {
        id: "answer",
        type: "assistant",
        finish: "stop",
        time: { created: 2, completed: 3 },
        content: [
          { type: "text", text: "I’m running the full checks.", native: { phase: "commentary" } },
          { type: "text", text: "The checks have finished.", native: { phase: "commentary" } },
          { type: "text", text: '{"approved":false}', native: { phase: "final_answer" } },
        ],
      },
    ],
  });
  return { host, events, finish: () => release() };
}

test("streamed commentary and lost final text events never replace the correlated terminal decision", async () => {
  const t = hostOf();
  const runtime = await createOpenCodeRuntime({ host: t.host });
  let ready: () => void = () => undefined;
  const session = new Promise<void>((resolve) => {
    ready = resolve;
  });
  try {
    const result = collectAgentRun(runtime, { ...request, onSession: () => ready() });
    await session;
    t.events.emit({ type: "session.text.ended", created: 1, data: { sessionID: "session", text: "I’m running the full checks." } });
    t.events.emit({ type: "session.text.ended", created: 2, data: { sessionID: "session", text: "The checks have finished." } });
    t.finish();
    expect(await result).toMatchObject({ text: '{"approved":false}', output: { approved: false }, sessionId: "session", costUsd: 1 });
  } finally {
    t.events.close();
    await runtime.close();
  }
});

test("concurrent reuse is rejected before either run can change the other's session configuration", async () => {
  const t = hostOf();
  let entered: () => void = () => undefined;
  let release: () => void = () => undefined;
  const changing = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let switches = 0;
  Object.assign(t.host.sessions, {
    switchAgent: async () => {
      switches++;
      entered();
      await blocked;
    },
  });
  const runtime = await createOpenCodeRuntime({ host: t.host });
  try {
    const first = collectAgentRun(runtime, { ...request, sessionId: "session" });
    await changing;
    await expect(collectAgentRun(runtime, { ...request, runId: "other", sessionId: "session" })).rejects.toThrow("active run");
    expect(switches).toBe(1);
    release();
    t.finish();
    expect((await first).output).toEqual({ approved: false });
    expect((await collectAgentRun(runtime, { ...request, runId: "third", sessionId: "session" })).output).toEqual({ approved: false });
    expect(switches).toBe(2);
  } finally {
    release();
    t.events.close();
    await runtime.close();
  }
});
