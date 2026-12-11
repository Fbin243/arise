import type { AgentEvent, AgentRuntime } from "@arise/sdk/ports";

export interface ChatActivity {
  step: string;
  startedAt: number;
  finishedAt: number | null;
}

function stepOf(event: AgentEvent): string | null {
  switch (event.type) {
    case "tool_call":
      return `Tool · ${event.name.slice(0, 160)}`;
    case "tool_result":
      return "Agent running";
    case "text":
      return "Responding";
    case "needs_input":
      return "Waiting for input";
    case "error":
      return "Error";
    case "result":
      return "Finishing";
    case "cost":
    case "done":
      return null;
  }
}

export function observeChatRuntime(runtime: AgentRuntime, update: (step: string) => void): AgentRuntime {
  return {
    id: runtime.id,
    capabilities: runtime.capabilities,
    async *start(request) {
      for await (const event of runtime.start(request)) {
        const step = stepOf(event);
        if (step !== null) update(step);
        yield event;
      }
    },
    abort: (runId) => runtime.abort(runId),
  };
}
