import type { ActionResult } from "@arise/sdk/plugin";
import type { NotifyEvent } from "@arise/sdk/ports";
import type { PauseInfo } from "../recovery/policy.js";
import type { StepStateName, StepStatus } from "../store/schema.js";
import type { CounterKind } from "../store/step-state.js";

export type StepState = StepStateName;

export const STEP_STATES: readonly StepState[] = [
  "pending",
  "ready",
  "running",
  "succeeded",
  "failed",
  "retry_wait",
  "paused",
  "waiting",
  "needs_human",
  "skipped",
  "cancelled",
];

export interface Tagged<K extends string> {
  kind: K;
  message: string;
}

export type StepError =
  | Tagged<"transient">
  | Tagged<"contended">
  | Tagged<"quota">
  | Tagged<"needs_input">
  | Tagged<"config">
  | Tagged<"fatal">;

export type StepErrorKind = StepError["kind"];

export interface StepFailure {
  kind: "error";
  error: StepError;
}

export type ActionStepResult = ActionResult & { waitBinding?: import("../registry/action-options.js").WaitOptions; contended?: string };

export type StepResult = ActionStepResult | StepFailure;

export type LoopOutcome = "fail" | "revise" | "timeout";
export type ResetCause = "restart" | "loop" | "rewind" | "goto" | "resume" | "guidance";
export type Verdict = "success" | "revise" | "fail" | "rerun";

export type StepEvent =
  | { type: "ready" }
  | { type: "start" }
  | { type: "outcome"; kind: "success" | "fail" | "revise" | "wait" | "halt"; detail: string; needsHuman?: boolean }
  | { type: "failure"; error: StepError }
  | { type: "timeout"; detail: string }
  | { type: "suspend"; detail: string }
  | { type: "timer" }
  | { type: "resume" }
  | { type: "decided"; verdict: Verdict; detail: string }
  | { type: "reset"; cause: ResetCause }
  | { type: "release" }
  | { type: "skip"; reason: string }
  | { type: "assume" }
  | { type: "interrupted" }
  | { type: "cancel"; reason: string }
  | { type: "matched" };

export type EventType = StepEvent["type"];

export const EVENT_TYPES: readonly EventType[] = [
  "ready",
  "start",
  "outcome",
  "failure",
  "timeout",
  "suspend",
  "timer",
  "resume",
  "decided",
  "reset",
  "release",
  "skip",
  "assume",
  "interrupted",
  "cancel",
  "matched",
];

export type Effect =
  | { type: "project"; status: StepStatus; detail: string | null }
  | { type: "counter"; kind: CounterKind; value: number }
  | { type: "clearCounters" }
  | { type: "setPause"; pause: PauseInfo }
  | { type: "pauseClock" }
  | { type: "timeline"; kind: string; detail: string }
  | { type: "rerun"; on: boolean }
  | { type: "dropPoll" }
  | { type: "notify"; text: string; actions: NotifyEvent["actions"] }
  | { type: "block"; reason: string }
  | { type: "route"; outcome: LoopOutcome; detail: string }
  | { type: "schedule"; kind: string; runAt: number; dedupeKey?: string };

export type DeferredEffect = Extract<Effect, { type: "dropPoll" | "notify" | "block" | "route" }>;

export interface TransitionCtx {
  stepId: string;
  now: number;
  emit: string | undefined;
  rules: Record<LoopOutcome, boolean>;
  retry: { attempts: number; max: number; delayMs: number };
  quota: { count: number; max: number; cooldownMin: number };
  resume: { count: number };
}

export type TransitionResult = { ok: true; state: StepState; effects: Effect[] } | { ok: false; reason: string };

export const DETAIL_MAX = 4000;
