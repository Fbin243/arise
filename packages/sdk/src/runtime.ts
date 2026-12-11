import type { AgentBinding, AgentFile } from "./port-types.js";

export interface RuntimeCapabilities {
  structuredOutput: boolean;
  tools: boolean;
  mcp: boolean;
  conversation: boolean;
  abort: boolean;
}

export type AgentEvent =
  | { type: "text"; text: string }
  | { type: "result"; runId: string; sessionId: string; text: string; status: "completed" | "needs_input"; messageId?: string }
  | { type: "tool_call"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; id: string; name: string; output: string; ok: boolean }
  | { type: "cost"; usd: number; tokens: number }
  | { type: "needs_input"; question: string }
  | { type: "error"; message: string }
  | { type: "done"; runId: string };

export interface AgentStartRequest {
  runId: string;
  questId: string;
  directory: string;
  agent: string;
  model: string;
  prompt: string;
  files?: AgentFile[];
  binding: AgentBinding;
  sessionId?: string;
  step?: string;
  outputSchema?: Record<string, unknown>;
  runtimeOptions?: Record<string, unknown>;
  onSession?: (sessionId: string) => void;
}

export interface AgentRuntime {
  readonly id: string;
  readonly capabilities: RuntimeCapabilities;
  start(req: AgentStartRequest): AsyncIterable<AgentEvent>;
  abort(runId: string): Promise<void>;
}

export const FULL_RUNTIME_CAPS: RuntimeCapabilities = {
  structuredOutput: true,
  tools: true,
  mcp: true,
  conversation: true,
  abort: true,
};
