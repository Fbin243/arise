import { describe, expect, it } from "bun:test";
import { parseConfig } from "../config.js";
import { type Step, StepSchema } from "../registry/schemas/pipeline.js";
import { backoffMs, isManualPause, parsePause, retryPolicy, stepTimeouts } from "./policy.js";

function stepOf(extra: Record<string, unknown> = {}): Step {
  return StepSchema.parse({ id: "s", uses: "script", ...extra });
}

const config = parseConfig("limits:\n  stepTimeoutMin: 10\n  stepIdleMin: 2\nrecovery:\n  retry: { max: 4, backoffSec: [5, 10] }\n");

describe("retryPolicy", () => {
  it("falls back to the configured retry settings", () => {
    expect(retryPolicy(stepOf(), config)).toEqual({ max: 4, backoffSec: [5, 10] });
  });

  it("lets a step override each field on its own", () => {
    expect(retryPolicy(stepOf({ retry: { max: 1 } }), config)).toEqual({ max: 1, backoffSec: [5, 10] });
    expect(retryPolicy(stepOf({ retry: { backoff: "7s" } }), config)).toEqual({ max: 4, backoffSec: [7] });
  });
});

describe("backoffMs", () => {
  it("indexes by attempt and repeats the last delay", () => {
    const policy = { max: 5, backoffSec: [5, 10] };
    expect(backoffMs(policy, 1, () => 0.5)).toBe(5000);
    expect(backoffMs(policy, 2, () => 0.5)).toBe(10_000);
    expect(backoffMs(policy, 5, () => 0.5)).toBe(10_000);
  });

  it("applies up to twenty percent of jitter either way", () => {
    const policy = { max: 1, backoffSec: [10] };
    expect(backoffMs(policy, 1, () => 0)).toBe(8000);
    expect(backoffMs(policy, 1, () => 1)).toBe(12_000);
  });

  it("uses thirty seconds when no delays are configured", () => {
    expect(backoffMs({ max: 1, backoffSec: [] }, 1, () => 0.5)).toBe(30_000);
  });
});

describe("stepTimeouts", () => {
  it("converts configured minutes and honours step overrides", () => {
    expect(stepTimeouts(stepOf(), config)).toEqual({ timeoutMs: 600_000, idleMs: 120_000 });
    expect(stepTimeouts(stepOf({ timeout: "1m", idle: "0s" }), config)).toEqual({ timeoutMs: 60_000, idleMs: 0 });
  });
});

describe("pause info", () => {
  it("parses a stored pause and fills missing fields", () => {
    expect(parsePause({ reason: "quota", step: "build", detail: "d", until: 5, at: 3 })).toEqual({
      reason: "quota",
      step: "build",
      detail: "d",
      until: 5,
      at: 3,
    });
    expect(parsePause({ reason: "manual" })).toEqual({ reason: "manual", step: "", detail: "", until: null, at: 0 });
  });

  it("rejects anything that is not a pause", () => {
    expect(parsePause(undefined)).toBeUndefined();
    expect(parsePause(null)).toBeUndefined();
    expect(parsePause("manual")).toBeUndefined();
    expect(parsePause({ reason: "other" })).toBeUndefined();
  });

  it("recognises manual pauses only", () => {
    expect(isManualPause({ reason: "manual" })).toBe(true);
    expect(isManualPause({ reason: "retry" })).toBe(false);
    expect(isManualPause(undefined)).toBe(false);
  });
});
