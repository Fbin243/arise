import type { QuestRow, Step, StepStatus } from "@arise/core";
import type { Engine } from "./engine.js";

function numberOf(v: unknown): number {
  return typeof v === "number" ? v : 0;
}

function settledStatus(q: Pick<QuestRow, "terminated">, status: StepStatus): StepStatus {
  return q.terminated !== 0 && status === "running" ? "halted" : status;
}

function gotos(step: Step): Record<string, string> {
  const out: Record<string, string> = {};
  if (step.on.fail !== undefined) out.fail = step.on.fail.goto;
  if (step.on.changes !== undefined) out.changes = step.on.changes.goto;
  if (step.on.timeout !== undefined) out.timeout = step.on.timeout.goto;
  return out;
}

export function questSteps(engine: Engine, questId: string) {
  const q = engine.store.mustQuest(questId);
  const def = engine.repos.get(q.repo_id)?.pipeline.registries.pipelines.get(q.pipeline)?.value;
  const config = engine.repos.get(q.repo_id)?.config;
  const facts = engine.store.facts(questId);
  const rows = new Map(engine.store.steps(questId).map((r) => [r.step_id, r]));
  const known = (def?.steps ?? []).map((s) => {
    const r = rows.get(s.id);
    rows.delete(s.id);
    return {
      id: s.id,
      kind: s.kind,
      stage: s.stage ?? s.id,
      bot: s.bot ?? null,
      needs: s.needs,
      on: gotos(s),
      status: settledStatus(q, r?.status ?? "pending"),
      attempts: r?.attempts ?? 0,
      detail: r?.detail ?? null,
      updatedAt: r?.updated_at ?? null,
      enteredAt: r?.entered_at ?? null,
      loops: {
        fail: numberOf(facts[`loops.${s.id}.fail`]),
        changes: numberOf(facts[`loops.${s.id}.changes`]),
        timeout: numberOf(facts[`loops.${s.id}.timeout`]),
      },
      retries: numberOf(facts[`retry.${s.id}`]),
      resumes: numberOf(facts[`resume.${s.id}`]),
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
