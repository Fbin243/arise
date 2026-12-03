import type { CheckInfo, CheckState, PrSnapshot } from "./types.js";

const FAILED_CONCLUSIONS = ["failure", "startup_failure", "action_required", "timed_out", "cancelled", "stale"];
const PASSED_CONCLUSIONS = ["success", "neutral", "skipped"];

export interface CheckRunLike {
  name: string;
  status: string;
  conclusion: string | null;
  title?: string | null;
  id: number;
  completed_at: string | null;
}

export interface CheckSuiteLike {
  status: string | null;
  conclusion: string | null;
  app: string;
}

export function runState(run: Pick<CheckRunLike, "name" | "status" | "conclusion">): CheckState {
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
  const checks = required.length === 0 ? snap.checks : snap.checks.filter((c) => required.includes(c.name));
  return { ...snap, ciState: effectiveCi(snap, required), checks };
}

export interface CheckCompletion {
  id: number;
  time: number;
}

export function compareCompletions(a: CheckCompletion, b: CheckCompletion): number {
  return a.time - b.time || a.id - b.id;
}

export function latestCompletion(checks: CheckInfo[], state: "success" | "failure"): (CheckCompletion & { name: string }) | undefined {
  let latest: (CheckCompletion & { name: string }) | undefined;
  for (const { id, name, completedAt, state: checkState } of checks) {
    if (checkState !== state || id === undefined || completedAt == null) continue;
    const time = Date.parse(completedAt);
    if (!Number.isFinite(time)) continue;
    const completion = { id, time, name };
    if (latest === undefined || compareCompletions(completion, latest) > 0) latest = completion;
  }
  return latest;
}

export function failedSummary(snap: Pick<PrSnapshot, "checks">): string {
  return snap.checks
    .filter((c) => c.state === "failure")
    .map((c) => (c.detail === undefined || c.detail === "" ? c.name : `${c.name} (${c.detail})`))
    .join("; ");
}

export function detailOf(conclusion: string | null, text: string | null | undefined): string {
  const t = (text ?? "").trim();
  const c = conclusion ?? "";
  if (t === "") return c;
  return c === "" ? t : `${c}: ${t}`;
}

export interface StatusLike {
  context: string;
  state: string;
  description: string | null;
}

function withDetail(name: string, state: CheckState, detail: string | undefined): CheckInfo {
  return state === "failure" && detail !== undefined && detail !== "" ? { name, state, detail } : { name, state };
}

export function collectChecks(
  runs: CheckRunLike[],
  suites: CheckSuiteLike[],
  statuses: StatusLike[],
  reviewContext: string,
): { checks: CheckInfo[]; reviewOk: boolean } {
  const checks: CheckInfo[] = [];
  for (const r of runs) {
    if (r.name === reviewContext) continue;
    const state = runState(r);
    checks.push({ ...withDetail(r.name, state, detailOf(r.conclusion, r.title)), id: r.id, completedAt: r.completed_at });
  }
  checks.push(...suiteFailures(suites));
  let reviewOk = false;
  for (const st of statuses) {
    if (st.context === reviewContext) {
      reviewOk = st.state === "success";
      continue;
    }
    checks.push(withDetail(st.context, statusState(st.state), st.description ?? undefined));
  }
  return { checks, reviewOk };
}
