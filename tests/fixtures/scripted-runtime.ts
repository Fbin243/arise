import { FULL_RUNTIME_CAPS, type AgentRuntime, type AgentStartRequest } from "@arise/sdk/ports";

export function scriptedRuntime(answer: (request: AgentStartRequest) => Promise<string | Record<string, unknown>>): AgentRuntime {
  return {
    id: "opencode",
    capabilities: FULL_RUNTIME_CAPS,
    async *start(request) {
      const value = await answer(request);
      const text = typeof value === "string" ? value : JSON.stringify(value);
      yield { type: "result", runId: request.runId, sessionId: `session-${request.runId}`, text, status: "completed" };
      yield { type: "done", runId: request.runId };
    },
    async abort() {},
  };
}
