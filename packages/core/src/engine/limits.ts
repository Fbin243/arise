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

export function budgetReason(d: EngineDeps, questId: string): string | null {
  const q = d.store.quests.must(questId);
  const verdict = checkBudget(
    {
      questCostUsd: d.store.costs.ofQuest(questId),
      dayCostUsd: d.store.costs.since(startOfDay()),
      questMinutes: q.started_at !== null ? (Date.now() - q.started_at) / MINUTE : 0,
      fixLoops: q.fix_loops,
      stopFilePresent: d.stopFileExists(),
    },
    limitsOf(d, questId),
  );
  return verdict.ok ? null : verdict.reason;
}

export function timeExceeded(d: EngineDeps, questId: string): boolean {
  const q = d.store.quests.must(questId);
  if (q.started_at === null || q.wait_since !== null) return false;
  return (Date.now() - q.started_at) / MINUTE >= limitsOf(d, questId).maxMinutes;
}
