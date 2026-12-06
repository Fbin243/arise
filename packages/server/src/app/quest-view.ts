import { type QuestRow, type Store, type StepFacts, displayOf, parsePause } from "@arise/core";
import { z } from "zod";
import { planView } from "./plan-view.js";
import type { StepRow, questSteps } from "./quest-steps.js";

const RouteFactSchema = z.object({
  by: z.enum(["explicit", "channel", "static", "script", "llm"]),
  rule: z.string().optional(),
  confidence: z.number().optional(),
});

export function routeOf(facts: Record<string, unknown>) {
  const parsed = RouteFactSchema.safeParse(facts["route"]);
  return parsed.success ? parsed.data : null;
}

type StepList = (questId: string) => ReturnType<typeof questSteps>;
type FactsOf = (q: QuestRow) => StepFacts;

function progressOf(steps: StepRow[]) {
  return steps.filter((s) => s.kind !== null).map((s) => ({ id: s.id, status: s.status }));
}

function withinAttempt(step: StepRow, ts: number): boolean {
  return step.enteredAt !== null && step.updatedAt !== null && ts >= step.enteredAt && ts <= step.updatedAt;
}

function approvalRequestOf(store: Store, questId: string, steps: StepRow[]): string | null {
  const gate = steps.find((step) => step.kind === "approval" && step.status === "wait");
  if (gate === undefined) return null;
  if (gate.enteredAt === null || gate.updatedAt === null) return gate.id;
  const event = store.questEvents.latestBetween(questId, "approval_requested", gate.enteredAt, gate.updatedAt);
  if (event === undefined || event.detail.trim() === "") return gate.id;
  const ambiguous = steps.some(
    (step) =>
      step !== gate && step.kind === "approval" && step.attempts > 0 && (step.status === "running" || withinAttempt(step, event.ts)),
  );
  return ambiguous ? gate.id : event.detail;
}

export function questView(store: Store, factsOf: FactsOf, steps: StepList, q: QuestRow) {
  const display = displayOf(store, q.id, factsOf(q));
  const facts = store.facts.all(q.id);
  const stepList = steps(q.id);
  return {
    id: q.id,
    repoId: q.repo_id,
    title: q.title,
    branch: q.ref,
    worktree: q.workdir,
    slug: q.slug,
    stage: q.stage,
    activity: q.activity,
    status: display.status,
    lane: display.lane,
    needsHumanReason: q.needs_human_reason,
    approvalRequest:
      display.status === "awaiting_approval" && display.lane === "needs_you" ? approvalRequestOf(store, q.id, stepList) : null,
    pause: parsePause(store.stepState.pause(q.id)) ?? null,
    progress: progressOf(stepList),
    fixLoops: q.fix_loops,
    costUsd: store.costs.ofQuest(q.id),
    facts,
    labels: store.labels.all(q.id),
    plan: planView(facts),
    createdAt: q.created_at,
    startedAt: q.started_at,
    updatedAt: q.updated_at,
  };
}

type ViewOf = (q: QuestRow) => ReturnType<typeof questView>;

export function questDetail(store: Store, viewOf: ViewOf, steps: StepList, questId: string) {
  const q = store.quests.get(questId);
  if (!q) return null;
  const costs = store.costs.byAgent(questId);
  const named = store.stepState.sessions(questId).map((s) => s.sessionId);
  const sessions = [...new Set([q.session_id, ...named, ...store.costs.sessionIds(questId)].filter((x): x is string => x !== null))];
  return {
    ...viewOf(q),
    sessions,
    prompt: q.prompt,
    sessionId: q.session_id,
    pipeline: q.pipeline,
    route: routeOf(store.facts.all(questId)),
    events: store.questEvents.list(questId),
    costs,
    steps: steps(questId),
  };
}
