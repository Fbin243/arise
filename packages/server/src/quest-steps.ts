import type { QuestRow, Step, StepStateRow, StepStatus } from "@arise/core";
import type { Engine } from "./engine.js";

function numberOf(v: unknown): number {
  return typeof v === "number" ? v : 0;
}

function loopsOf(state: StepStateRow | undefined, outcome: string): number {
  return numberOf(recordOf(state?.data.loops)[outcome]);
}

function recordOf(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v)) : {};
}

function settledStatus(q: Pick<QuestRow, "terminated">, status: StepStatus): StepStatus {
  return q.terminated !== 0 && status === "running" ? "halted" : status;
}

function gotos(step: Step): Record<string, string> {
  const out: Record<string, string> = {};
  if (step.on.fail !== undefined) out.fail = step.on.fail.goto;
  if (step.on.revise !== undefined) out.changes = step.on.revise.goto;
  if (step.on.timeout !== undefined) out.timeout = step.on.timeout.goto;
  return out;
}

export function questSteps(engine: Engine, questId: string) {
  const q = engine.store.quests.must(questId);
  const def = engine.runtimeFor(q)?.pipeline.registries.pipelines.get(q.pipeline)?.value;
  const config = engine.runtimeFor(q)?.config;
  const states = new Map(engine.store.stepState.list(questId).map((r) => [r.stepId, r]));
  const rows = new Map(engine.store.steps.list(questId).map((r) => [r.step_id, r]));
  const known = (def?.steps ?? []).map((s) => {
    const r = rows.get(s.id);
    rows.delete(s.id);
    return {
      id: s.id,
      kind: s.uses,
      stage: s.stage ?? s.id,
      bot: s.with.agent ?? null,
      needs: s.needs,
      on: gotos(s),
      status: settledStatus(q, r?.status ?? "pending"),
      attempts: r?.attempts ?? 0,
      detail: r?.detail ?? null,
      updatedAt: r?.updated_at ?? null,
      enteredAt: r?.entered_at ?? null,
      loops: {
        fail: loopsOf(states.get(s.id), "fail"),
        changes: loopsOf(states.get(s.id), "revise"),
        timeout: loopsOf(states.get(s.id), "timeout"),
      },
      retries: states.get(s.id)?.attempts ?? 0,
      resumes: numberOf(states.get(s.id)?.data.resumes),
      timeoutMin: s.timeoutMin ?? config?.limits.stepTimeoutMin ?? null,
      maxWaitMin: s.maxWaitMin ?? null,
    };
  });
  const orphans = [...rows.values()].map((r) => ({
    id: r.step_id,
    kind: null,
    stage: r.step_id,
    bot: null,
    needs: [],
    on: {},
    status: settledStatus(q, r.status),
    attempts: r.attempts,
    detail: r.detail,
    updatedAt: r.updated_at,
    enteredAt: null,
    loops: { fail: 0, changes: 0, timeout: 0 },
    retries: 0,
    resumes: 0,
    timeoutMin: null,
    maxWaitMin: null,
  }));
  return [...known, ...orphans];
}
