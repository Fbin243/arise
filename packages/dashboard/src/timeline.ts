import type { TimelineTransition } from "./api";

export type StepState = TimelineTransition["to"];
export type Tone = "ok" | "bad" | "active" | "wait" | "idle";

export interface Segment {
  state: StepState;
  start: number;
  end: number;
}

export interface TimelineLane {
  stepId: string;
  segments: Segment[];
}

export interface TimelineView {
  start: number;
  end: number;
  lanes: TimelineLane[];
}

const TERMINAL: readonly StepState[] = ["succeeded", "failed", "skipped", "cancelled"];

export function toneOf(state: StepState): Tone {
  switch (state) {
    case "succeeded":
    case "skipped":
      return "ok";
    case "failed":
    case "cancelled":
    case "needs_human":
      return "bad";
    case "running":
      return "active";
    case "waiting":
    case "paused":
    case "retry_wait":
      return "wait";
    case "pending":
    case "ready":
      return "idle";
  }
}

function isTerminal(state: StepState): boolean {
  return TERMINAL.includes(state);
}

export function timelineView(transitions: readonly TimelineTransition[], live: boolean, now: number): TimelineView {
  const first = transitions[0];
  if (first === undefined) return { start: now, end: now, lanes: [] };
  const last = transitions.reduce((at, t) => Math.max(at, t.at), first.at);
  const end = live ? Math.max(now, last) : last;
  const byStep = new Map<string, TimelineTransition[]>();
  for (const t of transitions) byStep.set(t.stepId, [...(byStep.get(t.stepId) ?? []), t]);
  const lanes = [...byStep].map(([stepId, rows]) => ({
    stepId,
    segments: rows.map((t, i) => {
      const next = rows[i + 1];
      const stops = isTerminal(t.to) ? t.at : (next?.at ?? end);
      return { state: t.to, start: t.at, end: Math.max(t.at, stops) };
    }),
  }));
  return { start: first.at, end, lanes };
}

export function placement(segment: Segment, view: TimelineView): { left: number; width: number } {
  const span = Math.max(1, view.end - view.start);
  return { left: ((segment.start - view.start) / span) * 100, width: ((segment.end - segment.start) / span) * 100 };
}
