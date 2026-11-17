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

export function countByKind(entries: TranscriptEntry[]): Record<TranscriptEntry["kind"], number> {
  const counts: Record<TranscriptEntry["kind"], number> = { prompt: 0, text: 0, reasoning: 0, tool: 0, error: 0 };
  for (const e of entries) counts[e.kind] += 1;
  return counts;
}
