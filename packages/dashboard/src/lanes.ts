import type { Lane, Quest } from "./api";

export const LANES: { id: Lane; title: string }[] = [
  { id: "needs_you", title: "Penalty zone" },
  { id: "working", title: "Hunting" },
  { id: "in_review", title: "In review" },
  { id: "ready_to_merge", title: "Ready to merge" },
  { id: "cleared", title: "Quest cleared" },
];

export function groupByLane(quests: Quest[]): Record<Lane, Quest[]> {
  const out: Record<Lane, Quest[]> = { needs_you: [], working: [], in_review: [], ready_to_merge: [], cleared: [] };
  for (const q of quests) out[q.lane].push(q);
  for (const l of Object.keys(out) as Lane[]) out[l].sort((a, b) => b.updatedAt - a.updatedAt);
  return out;
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function isNaming(q: Quest): boolean {
  return q.stage === "queued" && !q.slug;
}

export const STAGES: { id: string; label: string }[] = [
  { id: "planning", label: "Plan" },
  { id: "implementing", label: "Build" },
  { id: "verifying", label: "Verify" },
  { id: "reviewing", label: "Review" },
  { id: "pr_open", label: "PR" },
  { id: "ci_wait", label: "CI" },
  { id: "merging", label: "Merge" },
  { id: "done", label: "Done" },
];

export function stageIndex(stage: string): number {
  return STAGES.findIndex((s) => s.id === stage);
}

export type Tone = "bad" | "ok" | "agent" | "plain";

export function toneOf(kind: string): Tone {
  if (/fail|error|penalty|reject|stop|conflict/.test(kind)) return "bad";
  if (/pass|approve|cleared|merged|done/.test(kind)) return "ok";
  if (kind.startsWith("agent:")) return "agent";
  return "plain";
}

export function timeAgo(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

export function stageState(index: number, current: number): "done" | "current" | "todo" {
  if (index < current) return "done";
  return index === current ? "current" : "todo";
}
