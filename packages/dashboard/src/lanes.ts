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
