import { PAUSE_KEY, type QuestRow, displayOf, parsePause } from "@arise/core";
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
  const facts = store.facts(q.id);
  return {
    id: q.id,
    repoId: q.repo_id,
    title: q.title,
    branch: q.branch,
    worktree: q.worktree,
    slug: q.slug,
    stage: q.stage,
    activity: q.activity,
    status: display.status,
    lane: display.lane,
    needsHumanReason: q.needs_human_reason,
    pause: parsePause(store.fact(q.id, PAUSE_KEY)) ?? null,
    progress: progressOf(engine, q),
    fixLoops: q.fix_loops,
    costUsd: store.costOfQuest(q.id),
    facts,
    plan: planView(facts),
    createdAt: q.created_at,
    startedAt: q.started_at,
    updatedAt: q.updated_at,
  };
}

export function questDetail(engine: Engine, questId: string) {
  const q = engine.store.quest(questId);
  if (!q) return null;
  const costs = engine.store.db
    .prepare("SELECT agent, SUM(usd) AS usd, SUM(tokens) AS tokens, COUNT(*) AS runs FROM costs WHERE quest_id = ? GROUP BY agent")
    .all(questId);
  const named = Object.entries(engine.store.facts(questId)).flatMap(([k, v]) =>
    k.startsWith("session.") && typeof v === "string" ? [v] : [],
  );
  const costed = engine.store.db
    .prepare("SELECT DISTINCT session_id AS id FROM costs WHERE quest_id = ? AND session_id IS NOT NULL")
    .all(questId) as { id: string }[];
  const sessions = [...new Set([q.session_id, ...named, ...costed.map((r) => r.id)].filter((x): x is string => x !== null))];
  return {
    ...questView(engine, q),
    sessions,
    prompt: q.prompt,
    sessionId: q.session_id,
    pipeline: q.pipeline,
    events: engine.store.events(questId),
    costs,
    steps: engine.steps(questId),
  };
}
