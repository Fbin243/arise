import type { AgentStartRequest } from "@arise/sdk/ports";
import { OpenCode } from "@opencode/client";
import type { Host } from "../opencode-client.js";

export const binding = { system: "", permissions: { workspace: "read" as const }, skills: [], tools: [], mcps: [] };

type CreateInput = NonNullable<Parameters<Host["sessions"]["create"]>[0]>;

export type SessionMetadataStore = Map<string, CreateInput["metadata"]>;

export function fakeHost(outcome: string | (() => string) = "succeeded", stored: SessionMetadataStore = new Map()): Host {
  const client = OpenCode.make({
    baseUrl: "http://unused.test",
    fetch: Object.assign(() => Promise.reject(new Error("unexpected OpenCode request")), { preconnect: fetch.preconnect }),
  });
  const empty = { async *[Symbol.asyncIterator]() {} };
  const host: Host = { ...client, sessions: client.session, close: async () => undefined };
  Object.assign(host.event, { subscribe: () => empty });
  Object.assign(host.sessions, {
    create: (input: CreateInput) => {
      stored.set("ses-1", input.metadata);
      return Promise.resolve({ id: "ses-1" });
    },
    switchAgent: async () => undefined,
    switchModel: async () => undefined,
    update: (input: { sessionID: string; metadata?: CreateInput["metadata"] }) => {
      if (input.metadata !== undefined) stored.set(input.sessionID, input.metadata);
      return Promise.resolve();
    },
    prompt: async () => ({ id: "prompt-current" }),
    wait: async () => undefined,
    get: async (input: { sessionID: string }) => ({
      metadata: stored.get(input.sessionID),
      tokens: { input: 2, output: 3, reasoning: 0 },
      cost: 0.5,
      outcome: typeof outcome === "string" ? outcome : outcome(),
    }),
    context: async () => [
      { id: "prompt-current", type: "user", content: [] },
      {
        id: "answer-current",
        type: "assistant",
        finish: "stop",
        time: { created: 1, completed: 2 },
        content: [{ type: "text", text: "hello from oc" }],
      },
    ],
    list: async () => ({ data: [] }),
    interrupt: async () => undefined,
  });
  return host;
}

export const req: AgentStartRequest = {
  runId: "r1",
  questId: "q",
  directory: "/tmp",
  agent: "writer",
  model: "test/fake",
  prompt: "hi",
  binding,
};
