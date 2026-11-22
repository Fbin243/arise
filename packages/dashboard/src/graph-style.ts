import type { DagEdge, DagLayout } from "./dag";
import type { StepTone } from "./progress";

export type EdgeKind = DagEdge["kind"];

export const EDGE_KINDS: readonly EdgeKind[] = ["needs", "fail", "changes", "timeout"];

export const edgeColor: Record<EdgeKind, string> = {
  needs: "var(--color-accent)",
  fail: "var(--color-bad)",
  changes: "var(--color-warn)",
  timeout: "var(--color-warn)",
};

export const edgeDash: Record<EdgeKind, string | undefined> = {
  needs: undefined,
  fail: "6 4",
  changes: "6 4",
  timeout: "2 4",
};

export const edgeLabel: Record<EdgeKind, string> = {
  needs: "Next step",
  fail: "Retry on failure",
  changes: "Rework on changes requested",
  timeout: "Retry on timeout",
};

export const TONES: readonly StepTone[] = ["idle", "accent", "ok", "warn", "bad"];

export const toneLabel: Record<StepTone, string> = {
  idle: "Pending",
  accent: "Running",
  ok: "Done",
  warn: "Waiting or changes",
  bad: "Failed or halted",
};

export const toneSwatch: Record<StepTone, string> = {
  idle: "bg-line-2",
  accent: "bg-accent",
  ok: "bg-ok",
  warn: "bg-warn",
  bad: "bg-bad",
};

export function edgeKindsOf(layout: Pick<DagLayout, "edges">): EdgeKind[] {
  const used = new Set(layout.edges.map((e) => e.kind));
  return EDGE_KINDS.filter((k) => used.has(k));
}
