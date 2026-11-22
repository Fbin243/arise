import type { AriseConfig } from "../config.js";
import type { Step } from "../registry/schemas/pipeline.js";

export interface ResolvedRetry {
  max: number;
  backoffSec: number[];
}

export interface StepTimeouts {
  timeoutMs: number;
  idleMs: number;
}

const MINUTE = 60_000;

export function retryPolicy(step: Step, config: AriseConfig): ResolvedRetry {
  const base = config.recovery.retry;
  return { max: step.retry?.max ?? base.max, backoffSec: step.retry?.backoffSec ?? base.backoffSec };
}

export function backoffMs(policy: ResolvedRetry, attempt: number, random: () => number = Math.random): number {
  const last = policy.backoffSec[policy.backoffSec.length - 1] ?? 30;
  const base = policy.backoffSec[attempt - 1] ?? last;
  return Math.round(base * 1000 * (0.8 + 0.4 * random()));
}

export function stepTimeouts(step: Step, config: AriseConfig): StepTimeouts {
  return {
    timeoutMs: (step.timeoutMin ?? config.limits.stepTimeoutMin) * MINUTE,
    idleMs: (step.idleMin ?? config.limits.stepIdleMin) * MINUTE,
  };
}

export interface PauseInfo {
  reason: "retry" | "quota" | "manual";
  step: string;
  detail: string;
  until: number | null;
  at: number;
  queued?: true;
}

export function parsePause(v: unknown): PauseInfo | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const r = v as Record<string, unknown>;
  if (r["reason"] !== "retry" && r["reason"] !== "quota" && r["reason"] !== "manual") return undefined;
  return {
    reason: r["reason"],
    step: typeof r["step"] === "string" ? r["step"] : "",
    detail: typeof r["detail"] === "string" ? r["detail"] : "",
    until: typeof r["until"] === "number" ? r["until"] : null,
    at: typeof r["at"] === "number" ? r["at"] : 0,
    ...(r["queued"] === true ? { queued: true as const } : {}),
  };
}

export function isManualPause(v: unknown): boolean {
  return parsePause(v)?.reason === "manual";
}
