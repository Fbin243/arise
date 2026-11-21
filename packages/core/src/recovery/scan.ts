import type { AriseConfig } from "../config.js";
import type { QuestExecutor } from "../quest-executor.js";
import type { PipelineDef } from "../registry/schemas/pipeline.js";
import type { Store } from "../store/index.js";
import { QUEST_SCOPE } from "../store/reserved-keys.js";
import type { QuestRow } from "../store/quests.js";
import type { QuestStepRow } from "../store/steps.js";
import { parsePause, stepTimeouts } from "./policy.js";

export type FindingKind = "stuck" | "blocked" | "paused" | "approval";

export interface Finding {
  kind: FindingKind;
  questId: string;
  title: string;
  stepId: string | null;
  detail: string;
}

export interface ScanResult {
  findings: Finding[];
  advance: string[];
}

export interface ScanArgs {
  store: Store;
  config: AriseConfig;
  pipeline: QuestExecutor;
  repoId?: string;
  now?: number;
  dry?: boolean;
}

interface Scope {
  store: Store;
  config: AriseConfig;
  pipeline: QuestExecutor;
  now: number;
  dry: boolean;
  out: ScanResult;
}

const ZOMBIE_MS = 120_000;
const MINUTE = 60_000;

function minutes(ms: number): string {
  return String(Math.max(1, Math.round(ms / MINUTE)));
}

function due(s: Scope, mark: { questId: string; scope: string; name: string; since: number; everyMs: number }): boolean {
  const last = s.dry ? undefined : s.store.stepState.mark(mark.questId, mark.scope, mark.name);
  const ref = typeof last === "number" ? last : mark.since;
  if (s.now - ref < mark.everyMs) return false;
  if (!s.dry) s.store.stepState.setMark(mark.questId, mark.scope, mark.name, s.now);
  return true;
}

function quest(s: Scope, q: QuestRow): void {
  const remindMs = s.config.recovery.remindMin * MINUTE;
  const base = { questId: q.id, title: q.title };
  if (
    q.needs_human &&
    remindMs > 0 &&
    due(s, { questId: q.id, scope: QUEST_SCOPE, name: "remind.blocked", since: q.updated_at, everyMs: remindMs })
  ) {
    const since = minutes(s.now - q.updated_at);
    s.out.findings.push({
      ...base,
      kind: "blocked",
      stepId: null,
      detail: `waiting for you for ${since} min: ${q.needs_human_reason ?? "blocked"}`,
    });
  }
  const pause = parsePause(s.store.stepState.pause(q.id));
  if (
    pause?.reason === "quota" &&
    remindMs > 0 &&
    due(s, { questId: q.id, scope: QUEST_SCOPE, name: "remind.paused", since: pause.at, everyMs: remindMs })
  ) {
    s.out.findings.push({
      ...base,
      kind: "paused",
      stepId: pause.step,
      detail: `paused for ${minutes(s.now - pause.at)} min (quota): ${pause.detail}`,
    });
  }
}

function running(s: Scope, q: QuestRow, step: PipelineDef["steps"][number], row: QuestStepRow): void {
  if (row.status !== "running" || q.needs_human) return;
  const limit = Math.max(stepTimeouts(step, s.config).timeoutMs * 1.5, ZOMBIE_MS);
  const stale = s.now - row.updated_at;
  const orphan = !s.pipeline.guarded(q.id) && stale > ZOMBIE_MS;
  const marker = "alert.stuck";
  if (!(orphan || stale > limit) || (!s.dry && s.store.stepState.mark(q.id, step.id, marker) === row.updated_at)) return;
  if (!s.dry) s.store.stepState.setMark(q.id, step.id, marker, row.updated_at);
  const why = orphan ? "nothing is executing it" : "past its timeout";
  s.out.findings.push({
    kind: "stuck",
    questId: q.id,
    title: q.title,
    stepId: step.id,
    detail: `step ${step.id} has been running for ${minutes(stale)} min and ${why}`,
  });
}

function waiting(s: Scope, q: QuestRow, step: PipelineDef["steps"][number], row: QuestStepRow): void {
  if (row.status !== "wait") return;
  const since = row.entered_at ?? row.updated_at;
  if (step.uses === "approval") {
    if (
      step.remindMin !== undefined &&
      due(s, { questId: q.id, scope: step.id, name: "remind", since, everyMs: step.remindMin * MINUTE })
    ) {
      s.out.findings.push({
        kind: "approval",
        questId: q.id,
        title: q.title,
        stepId: step.id,
        detail: `approval ${step.id} has been waiting for ${minutes(s.now - since)} min`,
      });
    }
    return;
  }
  if (step.maxWaitMin !== undefined && s.now - since >= step.maxWaitMin * MINUTE) s.out.advance.push(q.id);
}

export function scanQuests(a: ScanArgs): ScanResult {
  const s: Scope = {
    store: a.store,
    config: a.config,
    pipeline: a.pipeline,
    now: a.now ?? Date.now(),
    dry: a.dry === true,
    out: { findings: [], advance: [] },
  };
  for (const q of a.store.quests.all()) {
    if (q.completed || q.terminated || (a.repoId !== undefined && q.repo_id !== a.repoId)) continue;
    let def: PipelineDef;
    try {
      def = a.pipeline.definition(q.id);
    } catch {
      continue;
    }
    quest(s, q);
    const rows = new Map(a.store.steps.list(q.id).map((r) => [r.step_id, r]));
    for (const step of def.steps) {
      const row = rows.get(step.id);
      if (row === undefined) continue;
      running(s, q, step, row);
      waiting(s, q, step, row);
    }
  }
  return s.out;
}
