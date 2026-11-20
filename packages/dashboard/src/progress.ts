import type { DagEdgeInput, DagNodeInput } from "./dag";
import type { QuestPause, QuestStep, StepStatus } from "./api-types";

export type StepTone = "ok" | "bad" | "warn" | "accent" | "idle";

export const STEP_TONE: Record<StepStatus, StepTone> = {
  pending: "idle",
  running: "accent",
  success: "ok",
  fail: "bad",
  changes: "warn",
  wait: "warn",
  halted: "bad",
  timeout: "bad",
};

export function questGraph(steps: QuestStep[]): { nodes: DagNodeInput[]; edges: DagEdgeInput[] } {
  const known = steps.filter((s) => s.kind !== null);
  const ids = new Set(known.map((s) => s.id));
  const nodes = known.map((s) => ({ id: s.id, kind: s.kind ?? "", stage: s.stage, bot: s.bot, waits: [] }));
  const edges: DagEdgeInput[] = [];
  for (const s of known) {
    for (const n of s.needs) if (ids.has(n)) edges.push({ from: n, to: s.id, kind: "needs" });
    for (const kind of ["fail", "changes", "timeout"] as const) {
      const to = s.on[kind];
      if (to !== undefined && ids.has(to)) edges.push({ from: s.id, to, kind });
    }
  }
  return { nodes, edges };
}

export function loopTotal(s: QuestStep): number {
  return s.loops.fail + s.loops.changes + s.loops.timeout;
}

export function inStepMs(s: QuestStep, now: number): number | null {
  if (s.status !== "running" && s.status !== "wait") return null;
  const since = s.enteredAt ?? s.updatedAt;
  return since === null ? null : Math.max(0, now - since);
}

export function currentStep(steps: QuestStep[]): QuestStep | undefined {
  const order: StepStatus[] = ["running", "timeout", "fail", "halted", "changes", "wait", "pending"];
  for (const status of order) {
    const hit = steps.find((s) => s.status === status);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

export function stepSummary(s: QuestStep, now: number, format: (ms: number) => string): string {
  const parts: string[] = [s.status];
  const spent = inStepMs(s, now);
  if (spent !== null) parts.push(format(spent));
  if (s.attempts > 1) parts.push(`x${String(s.attempts)}`);
  const loops = loopTotal(s);
  if (loops > 0) parts.push(`loop ${String(loops)}`);
  if (s.retries > 0) parts.push(`retry ${String(s.retries)}`);
  return parts.join(" · ");
}

export function limitNote(s: QuestStep, now: number, format: (ms: number) => string): string | null {
  const spent = inStepMs(s, now);
  if (spent === null) return null;
  if (s.status === "wait" && s.maxWaitMin !== null) return `waiting ${format(spent)} of at most ${String(s.maxWaitMin)} min`;
  if (s.status === "running" && s.timeoutMin !== null && s.timeoutMin > 0)
    return `running ${format(spent)} of ${String(s.timeoutMin)} min timeout`;
  return null;
}

export function pauseNote(p: QuestPause, now: number, format: (ms: number) => string): string {
  if (p.reason === "retry") {
    const wait = p.until === null ? "" : ` in ${format(Math.max(0, p.until - now))}`;
    return `Transient error on ${p.step}; retrying${wait}: ${p.detail}`;
  }
  if (p.reason === "manual") return `Paused by hand${p.step === "" ? "" : ` on ${p.step}`}; the clock is stopped until you resume.`;
  const when = p.until === null ? "until you resume it" : `until ${new Date(p.until).toLocaleTimeString()}`;
  return `Paused (quota, credit or auth) on ${p.step} ${when}: ${p.detail}`;
}

export function progressStates(steps: { id: string; status: StepStatus }[]): StepTone[] {
  return steps.map((s) => STEP_TONE[s.status]);
}
