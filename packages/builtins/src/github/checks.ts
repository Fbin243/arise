import type { CheckInfo, CheckState, PrSnapshot } from "./types.js";

const FAILED_CONCLUSIONS = ["failure", "startup_failure", "action_required", "timed_out", "cancelled", "stale"];
const PASSED_CONCLUSIONS = ["success", "neutral", "skipped"];

export interface CheckRunLike {
  name: string;
  status: string;
  conclusion: string | null;
}

export interface CheckSuiteLike {
  status: string | null;
  conclusion: string | null;
  app: string;
}

export function runState(run: CheckRunLike): CheckState {
  if (run.status !== "completed") return "pending";
  const c = run.conclusion ?? "";
  if (PASSED_CONCLUSIONS.includes(c)) return "success";
  return "failure";
}

export function statusState(state: string): CheckState {
  if (state === "success") return "success";
  if (state === "pending") return "pending";
  return "failure";
}

export function suiteFailures(suites: CheckSuiteLike[]): CheckInfo[] {
  return suites
    .filter((s) => s.status === "completed" && FAILED_CONCLUSIONS.includes(s.conclusion ?? ""))
    .map((s) => ({ name: `suite:${s.app}`, state: "failure" as const }));
}

export function summarize(states: CheckState[]): PrSnapshot["ciState"] {
  if (states.length === 0) return "none";
  if (states.includes("failure")) return "failure";
  if (states.includes("pending")) return "pending";
  return "success";
}

function worst(states: CheckState[]): CheckState {
  if (states.includes("failure")) return "failure";
  if (states.includes("pending")) return "pending";
  return "success";
}

export function effectiveCi(snap: Pick<PrSnapshot, "ciState" | "checks">, required: string[]): PrSnapshot["ciState"] {
  if (required.length === 0) return snap.ciState;
  const states = required.map((name) => {
    const hits = snap.checks.filter((c) => c.name === name).map((c) => c.state);
    return hits.length === 0 ? "pending" : worst(hits);
  });
  return worst(states);
}

export function ciGreen(state: PrSnapshot["ciState"], ciOptional: boolean, required: string[]): boolean {
  if (state === "success") return true;
  return state === "none" && ciOptional && required.length === 0;
}

export function withEffectiveCi(snap: PrSnapshot, required: string[]): PrSnapshot {
  return { ...snap, ciState: effectiveCi(snap, required) };
}
