import type { ActivityLine, AgentEvent } from "@arise/sdk/ports";

interface Base {
  created: number;
}

interface StructuredError {
  message: string;
  type?: string;
  status?: number;
  response?: { body: string };
  retryAfterMs?: number;
}

interface ToolContent {
  type: string;
  text?: string | undefined;
}

export type ActivityEvent =
  | (Base & { type: "session.execution.started"; data: { sessionID: string } })
  | (Base & { type: "session.execution.failed"; data: { sessionID: string; error: StructuredError } })
  | (Base & { type: "session.tool.input.started"; data: { id: string; name: string } })
  | (Base & { type: "session.tool.called"; data: { sessionID: string; id: string; input: Record<string, unknown> } })
  | (Base & { type: "session.tool.success"; data: { sessionID: string; id: string; content: readonly ToolContent[] } })
  | (Base & { type: "session.tool.failed"; data: { sessionID: string; id: string; error: StructuredError } })
  | (Base & { type: "session.text.ended"; data: { sessionID: string; text: string } })
  | (Base & { type: "session.reasoning.ended"; data: { sessionID: string; text: string } })
  | (Base & { type: "session.step.started"; data: { sessionID: string } })
  | (Base & { type: "session.step.failed"; data: { sessionID: string; assistantMessageID: string; error: StructuredError } })
  | (Base & {
      type: "session.retry.scheduled";
      data: { sessionID: string; assistantMessageID: string; at: number; error: StructuredError };
    });

export interface ActivityState {
  toolNames: Map<string, string>;
  steps: Map<string, number>;
}

export interface MappedActivity {
  sessionID: string;
  kind: ActivityLine["kind"];
  text: string;
  ts: number;
}

export const ACTIVITY_EVENT_TYPES = [
  "session.execution.started",
  "session.execution.failed",
  "session.tool.input.started",
  "session.tool.called",
  "session.tool.success",
  "session.tool.failed",
  "session.text.ended",
  "session.reasoning.ended",
  "session.step.started",
  "session.step.failed",
  "session.retry.scheduled",
] as const;

export function createActivityState(): ActivityState {
  return { toolNames: new Map(), steps: new Map() };
}

export function shorten(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

export function inputSummary(input: Record<string, unknown>): string {
  const value = Object.values(input).find((v): v is string => typeof v === "string");
  return (value ?? "").replace(/\s+/g, " ");
}

function contentText(content: readonly ToolContent[]): string {
  return content
    .map((c) => (c.type === "text" && typeof c.text === "string" ? c.text : ""))
    .join(" ")
    .trim();
}

function line(sessionID: string, kind: ActivityLine["kind"], text: string, ts: number): MappedActivity {
  return { sessionID, kind, text, ts };
}

function labelled(label: string, mark: string, detail: string): string {
  return detail === "" ? `${label} ${mark}` : `${label} ${mark} ${shorten(detail)}`;
}

function takeToolName(state: ActivityState, id: string): string {
  const name = state.toolNames.get(id) ?? "tool";
  state.toolNames.delete(id);
  return name;
}

export function toAgentEvent(event: ActivityEvent, state: ActivityState): AgentEvent | null {
  switch (event.type) {
    case "session.execution.started":
      state.steps.delete(event.data.sessionID);
      return null;
    case "session.execution.failed":
    case "session.step.failed":
      return { type: "error", message: event.data.error.message };
    case "session.tool.input.started":
      state.toolNames.set(event.data.id, event.data.name);
      return null;
    case "session.tool.called":
      return {
        type: "tool_call",
        id: event.data.id,
        name: state.toolNames.get(event.data.id) ?? "tool",
        input: event.data.input,
      };
    case "session.tool.success":
      return {
        type: "tool_result",
        id: event.data.id,
        name: takeToolName(state, event.data.id),
        output: contentText(event.data.content),
        ok: true,
      };
    case "session.tool.failed":
      return {
        type: "tool_result",
        id: event.data.id,
        name: takeToolName(state, event.data.id),
        output: event.data.error.message,
        ok: false,
      };
    case "session.text.ended":
      return { type: "text", text: event.data.text };
    case "session.reasoning.ended":
    case "session.step.started":
    case "session.retry.scheduled":
      return null;
  }
}

export function toActivity(event: ActivityEvent, state: ActivityState): MappedActivity | null {
  switch (event.type) {
    case "session.execution.started":
      state.steps.delete(event.data.sessionID);
      return null;
    case "session.execution.failed":
      return line(event.data.sessionID, "error", shorten(event.data.error.message), event.created);
    case "session.tool.input.started":
      state.toolNames.set(event.data.id, event.data.name);
      return null;
    case "session.tool.called":
      return line(
        event.data.sessionID,
        "tool",
        `${state.toolNames.get(event.data.id) ?? "tool"} ${inputSummary(event.data.input)}`,
        event.created,
      );
    case "session.tool.success": {
      const name = takeToolName(state, event.data.id);
      return line(event.data.sessionID, "result", labelled(name, "✓", contentText(event.data.content)), event.created);
    }
    case "session.tool.failed": {
      const name = takeToolName(state, event.data.id);
      return line(event.data.sessionID, "error", labelled(name, "✗", event.data.error.message), event.created);
    }
    case "session.text.ended":
      return line(event.data.sessionID, "text", event.data.text, event.created);
    case "session.reasoning.ended":
      return line(event.data.sessionID, "reasoning", shorten(event.data.text), event.created);
    case "session.step.started": {
      const n = (state.steps.get(event.data.sessionID) ?? 0) + 1;
      state.steps.set(event.data.sessionID, n);
      return n > 1 ? line(event.data.sessionID, "step", `step ${String(n)}`, event.created) : null;
    }
    case "session.step.failed":
      return line(event.data.sessionID, "error", shorten(event.data.error.message), event.created);
    case "session.retry.scheduled": {
      const seconds = Math.max(0, Math.round((event.data.at - event.created) / 1000));
      return line(event.data.sessionID, "error", `retry in ${String(seconds)}s: ${shorten(event.data.error.message)}`, event.created);
    }
  }
}
