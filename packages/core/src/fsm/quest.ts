import type { StepState } from "./types.js";

export type QuestState = "queued" | "running" | "waiting" | "paused" | "blocked" | "done" | "stopped";

export type PauseReason = "retry" | "quota" | "manual";

export interface QuestInputs {
  steps: readonly StepState[];
  completed: boolean;
  terminated: boolean;
  needsHuman: boolean;
  pause: PauseReason | undefined;
}

export function isSettled(state: StepState): boolean {
  return state === "succeeded" || state === "skipped";
}

export function allSettled(steps: readonly StepState[]): boolean {
  return steps.length > 0 && steps.every(isSettled);
}

export function questState(i: QuestInputs): QuestState {
  if (i.completed) return "done";
  if (i.terminated) return "stopped";
  if (allSettled(i.steps)) return "done";
  if (i.needsHuman) return "blocked";
  if (i.pause !== undefined) return "paused";
  if (i.steps.some((s) => s === "running" || s === "ready")) return "running";
  if (i.steps.some((s) => s === "waiting")) return "waiting";
  return i.steps.every((s) => s === "pending") ? "queued" : "running";
}

export function haltsExecution(i: QuestInputs): boolean {
  const state = questState({ ...i, steps: [] });
  return state === "blocked" || state === "done" || state === "stopped" || i.pause === "manual";
}
