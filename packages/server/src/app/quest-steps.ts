import { type QuestRow, type Step, type StepStateRow, type StepStatus, type Store, renderTemplate } from "@arise/core";
import type { ConfigRuntime, QuestRuntime } from "./config-runtime.js";
import { stepIo } from "./step-io.js";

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
  input: string | null;
  outputs: string | null;
  updatedAt: number | null;
  enteredAt: number | null;
  loops: { fail: number; revise: number; timeout: number };
  retries: number;
  resumes: number;
  timeoutMin: number | null;
  maxWaitMin: number | null;
  sessionIds: string[];
  approvalText?: string;
  approvalPreview?: string;
}

const MAX_APPROVAL_PREVIEW_BYTES = 750_000;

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

function approvalContent(runtime: QuestRuntime | undefined, questId: string, step: Step, status: StepRow["status"]) {
  if (step.uses !== "approval" || runtime === undefined) return {};
  const deps = runtime.pipeline.engineDeps;
  const message = step.with["message"];
  const preview = step.with["preview"];
  const text = typeof message === "string" ? renderTemplate(deps, questId, message) : undefined;
  const rendered =
    typeof preview === "string" && (status === "wait" || status === "halted") ? renderTemplate(deps, questId, preview) : undefined;
  return {
    ...(text !== undefined ? { approvalText: text } : {}),
    ...(rendered !== undefined && Buffer.byteLength(rendered) <= MAX_APPROVAL_PREVIEW_BYTES ? { approvalPreview: rendered } : {}),
  };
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
  const io = stepIo(store, runtime?.pipeline.engineDeps, questId);
  const known = (def?.steps ?? []).map((s): StepRow => {
    const r = rows.get(s.id);
    rows.delete(s.id);
    const status = settledStatus(q, r?.status ?? "pending");
    return {
      id: s.id,
      kind: s.uses,
      stage: s.stage ?? s.id,
      bot: typeof s.with["agent"] === "string" ? s.with["agent"] : null,
      needs: s.needs,
      on: gotos(s),
      status,
      attempts: r?.attempts ?? 0,
      detail: r?.detail ?? null,
      outputFile: r?.output_file ? { reference: r.output_file, chars: r.output_chars } : null,
      ...io.fields(s.id, s.with, status),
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
      ...approvalContent(runtime, questId, s, status),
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
      ...io.fields(r.step_id, null, null),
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
