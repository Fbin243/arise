import type { Lane, StatusHint } from "@arise/sdk/plugin";

export type Activity = "active" | "idle" | "waiting_input" | "blocked" | "exited";

export interface QuestFacts {
  terminated: boolean;
  completed: boolean;
  needsHuman: boolean;
  approvalWait?: boolean;
  haltedStep?: boolean;
  runningStep?: boolean;
  stepsComplete?: boolean;
  waiting?: boolean;
  activity: Activity;
  hint?: StatusHint;
  pause?: "retry" | "quota" | "manual";
}

export type DisplayStatus = string;

export interface Display {
  status: DisplayStatus;
  lane: Lane;
}

const DONE: Display = { status: "done", lane: "done" };

export function parseHint(v: unknown): StatusHint | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const { status, lane } = v as { status?: unknown; lane?: unknown };
  if (typeof status !== "string") return undefined;
  const lanes: unknown[] = LANE_ORDER;
  return lanes.includes(lane) ? { status, lane: lane as Lane } : undefined;
}

export function deriveDisplay(f: QuestFacts): Display {
  if (f.completed) return DONE;
  if (f.terminated) return { status: "terminated", lane: "terminated" };
  if (f.stepsComplete) return DONE;
  if (f.pause !== undefined && !f.needsHuman) return { status: f.pause === "retry" ? "retrying" : "paused", lane: "waiting" };
  if (f.hint?.lane === "needs_you") return f.hint;
  if (f.approvalWait) return { status: "awaiting_approval", lane: "needs_you" };
  if (f.needsHuman || f.activity === "waiting_input" || f.activity === "blocked") return { status: "needs_input", lane: "needs_you" };
  if (f.haltedStep) return { status: "halted", lane: "needs_you" };
  return activityDisplay(f);
}

function activityDisplay(f: QuestFacts): Display {
  if (f.hint !== undefined) return f.hint;
  if (f.waiting) return { status: "waiting", lane: "waiting" };
  if (f.activity === "active") return { status: "working", lane: "working" };
  return { status: f.runningStep ? "running" : "idle", lane: "working" };
}

export function deriveStatus(f: QuestFacts): DisplayStatus {
  return deriveDisplay(f).status;
}

export const LANE_ORDER: Lane[] = ["needs_you", "working", "waiting", "done", "terminated"];
