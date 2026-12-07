import { checkBudget } from "../budget.js";
import type { AriseConfig } from "../config.js";
import type { EngineDeps } from "./deps.js";

const MINUTE = 60_000;

function startOfDay(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function limitsOf(d: EngineDeps, questId: string): AriseConfig["limits"] {
  const pipeline = d.store.quests.must(questId).pipeline;
  const own = d.pipelines.get(pipeline)?.value.limits ?? {};
  return {
    ...d.config.limits,
    ...(own.maxFixLoops === undefined ? {} : { maxFixLoops: own.maxFixLoops }),
    ...(own.maxMinutes === undefined ? {} : { maxMinutes: own.maxMinutes }),
    ...(own.maxCostPerQuestUsd === undefined ? {} : { maxCostPerQuestUsd: own.maxCostPerQuestUsd }),
  };
}

function labelReason(d: EngineDeps, questId: string): string | null {
  const { byLabel } = d.config.limits;
  for (const [key, value] of Object.entries(d.store.labels.all(questId))) {
    const max = byLabel[key]?.[value]?.maxCostPerDayUsd;
    if (max === undefined) continue;
    if (d.store.costs.sinceFor(d.store.labels.questsWith(key, value), startOfDay()) >= max)
      return `label ${key}=${value} daily cost cap reached`;
  }
  return null;
}

export function budgetReason(d: EngineDeps, questId: string): string | null {
  const q = d.store.quests.must(questId);
  const verdict = checkBudget(
    {
      questCostUsd: d.store.costs.ofQuest(questId),
      dayCostUsd: d.store.costs.since(startOfDay()),
      questMinutes: q.started_at !== null ? ((q.wait_since ?? Date.now()) - q.started_at) / MINUTE : 0,
      fixLoops: q.fix_loops,
      stopFilePresent: d.stopFileExists(),
    },
    limitsOf(d, questId),
  );
  return verdict.ok ? labelReason(d, questId) : verdict.reason;
}

export function timeExceeded(d: EngineDeps, questId: string): boolean {
  const q = d.store.quests.must(questId);
  if (q.started_at === null || q.wait_since !== null) return false;
  return (Date.now() - q.started_at) / MINUTE >= limitsOf(d, questId).maxMinutes;
}
