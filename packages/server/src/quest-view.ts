import { type QuestRow, displayOf, parsePause } from "@arise/core";
import type { Engine } from "./engine.js";
import { planView } from "./plan-view.js";

function progressOf(engine: Engine, q: QuestRow) {
  return engine
    .steps(q.id)
    .filter((s) => s.kind !== null)
    .map((s) => ({ id: s.id, status: s.status }));
}

export function questView(engine: Engine, q: QuestRow) {
  const { store } = engine;
  const display = displayOf(store, q.id, engine.stepFacts(q));
  const facts = store.facts.all(q.id);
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
    pause: parsePause(store.stepState.pause(q.id)) ?? null,
    progress: progressOf(engine, q),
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

export function questDetail(engine: Engine, questId: string) {
  const q = engine.store.quests.get(questId);
  if (!q) return null;
  const costs = engine.store.costs.byAgent(questId);
  const named = engine.store.stepState.sessions(questId).map((s) => s.sessionId);
  const sessions = [...new Set([q.session_id, ...named, ...engine.store.costs.sessionIds(questId)].filter((x): x is string => x !== null))];
  return {
    ...questView(engine, q),
    sessions,
    prompt: q.prompt,
    sessionId: q.session_id,
    pipeline: q.pipeline,
    events: engine.store.questEvents.list(questId),
    costs,
    steps: engine.steps(questId),
  };
}
