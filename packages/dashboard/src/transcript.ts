import type { TranscriptEntry, TranscriptSession } from "./api";

type ToolStatus = Extract<TranscriptEntry, { kind: "tool" }>["status"];

export function statusMark(status: ToolStatus): string {
  switch (status) {
    case "completed":
      return "✓";
    case "error":
      return "✗";
    case "running":
      return "…";
  }
}

export type ToolCategory = "tool" | "skill" | "mcp" | "agent";

export function toolCategory(name: string): ToolCategory {
  if (name === "skill") return "skill";
  if (name === "task") return "agent";
  if (/^[a-z0-9-]+_[a-z0-9_-]+$/i.test(name) && !name.startsWith("todo")) return "mcp";
  return "tool";
}

export function formatCost(cost: number): string {
  return `$${cost.toFixed(2)}`;
}

export function sessionLabel(s: TranscriptSession, formatTime: (ms: number) => string): string {
  const parts = [s.agent, s.title, formatTime(s.created), formatCost(s.cost)];
  return parts.filter((p) => p.length > 0).join(" · ");
}

export function isTruncated(entry: TranscriptEntry): boolean {
  switch (entry.kind) {
    case "error":
      return false;
    case "prompt":
    case "text":
    case "reasoning":
    case "tool":
      return entry.truncated;
  }
}
