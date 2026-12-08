import type { QuestRow, Step, StepStateRow, StepStatus, Store } from "@arise/core";
import type { ConfigRuntime } from "./config-runtime.js";

function numberOf(v: unknown): number {
  return typeof v === "number" ? v : 0;
}

function loopsOf(state: StepStateRow | undefined, outcome: string): number {
  return numberOf(recordOf(state?.data["loops"])[outcome]);
}

function recordOf(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v)) : {};
}

function settledStatus(q: Pick<QuestRow, "terminated">, status: StepStatus): Exclude<StepStatus, "changes"> | "revise" {
  if (status === "changes") return "revise";
  return q.terminated !== 0 && status === "running" ? "halted" : status;
}

function gotos(step: Step): Record<string, string> {
  const out: Record<string, string> = {};
  if (step.on.fail !== undefined) out["fail"] = step.on.fail.goto;
  if (step.on.revise !== undefined) out["revise"] = step.on.revise.goto;
  if (step.on.timeout !== undefined) out["timeout"] = step.on.timeout.goto;
  return out;
}

export interface StepsScope {
  store: Store;
  config: Pick<ConfigRuntime, "runtimeFor">;
}

export interface StepRow {
  id: string;
  kind: string | null;
  stage: string;
  bot: string | null;
  needs: string[];
  on: Record<string, string>;
  status: Exclude<StepStatus, "changes"> | "revise";
  attempts: number;
  detail: string | null;
  outputFile: { reference: string; chars: number | null } | null;
  updatedAt: number | null;
  enteredAt: number | null;
  loops: { fail: number; revise: number; timeout: number };
  retries: number;
  resumes: number;
  timeoutMin: number | null;
  maxWaitMin: number | null;
  sessionIds: string[];
}

function sessionsByStep(store: Store, questId: string): Map<string, string[]> {
  const byStep = new Map<string, string[]>();
  const add = (stepId: string | null, sessionId: string | null) => {
    if (stepId === null || sessionId === null) return;
    const known = byStep.get(stepId) ?? [];
    if (!known.includes(sessionId)) byStep.set(stepId, [...known, sessionId]);
  };
  for (const row of store.stepState.sessions(questId)) add(row.name, row.sessionId);
  for (const row of store.costs.list(questId)) add(row.step, row.session_id);
  return byStep;
}

export function questSteps(scope: StepsScope, questId: string): StepRow[] {
  const { store } = scope;
  const q = store.quests.must(questId);
  const runtime = scope.config.runtimeFor(q);
  const def = runtime?.pipeline.registries.pipelines.get(q.pipeline)?.value;
  const config = runtime?.config;
  const states = new Map(store.stepState.list(questId).map((r) => [r.stepId, r]));
  const rows = new Map(store.steps.list(questId).map((r) => [r.step_id, r]));
  const sessions = sessionsByStep(store, questId);
  const known = (def?.steps ?? []).map((s): StepRow => {
    const r = rows.get(s.id);
    rows.delete(s.id);
    return {
      id: s.id,
      kind: s.uses,
      stage: s.stage ?? s.id,
      bot: typeof s.with["agent"] === "string" ? s.with["agent"] : null,
      needs: s.needs,
      on: gotos(s),
      status: settledStatus(q, r?.status ?? "pending"),
      attempts: r?.attempts ?? 0,
      detail: r?.detail ?? null,
      outputFile: r?.output_file ? { reference: r.output_file, chars: r.output_chars } : null,
      updatedAt: r?.updated_at ?? null,
      enteredAt: r?.entered_at ?? null,
      loops: {
        fail: loopsOf(states.get(s.id), "fail"),
        revise: loopsOf(states.get(s.id), "revise"),
        timeout: loopsOf(states.get(s.id), "timeout"),
      },
      retries: states.get(s.id)?.attempts ?? 0,
      resumes: numberOf(states.get(s.id)?.data["resumes"]),
      timeoutMin: s.timeoutMin ?? config?.limits.stepTimeoutMin ?? null,
      maxWaitMin: s.maxWaitMin ?? null,
      sessionIds: sessions.get(s.id) ?? [],
    };
  });
  const orphans = [...rows.values()].map(
    (r): StepRow => ({
      id: r.step_id,
      kind: null,
      stage: r.step_id,
      bot: null,
      needs: [],
      on: {},
      status: settledStatus(q, r.status),
      attempts: r.attempts,
      detail: r.detail,
      outputFile: r.output_file ? { reference: r.output_file, chars: r.output_chars } : null,
      updatedAt: r.updated_at,
      enteredAt: null,
      loops: { fail: 0, revise: 0, timeout: 0 },
      retries: 0,
      resumes: 0,
      timeoutMin: null,
      maxWaitMin: null,
      sessionIds: sessions.get(r.step_id) ?? [],
    }),
  );
  return [...known, ...orphans];
}
