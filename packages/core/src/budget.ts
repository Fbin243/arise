import type { AriseConfig } from "./config.js";

export interface BudgetState {
  questCostUsd: number;
  dayCostUsd: number;
  questMinutes: number;
  fixLoops: number;
  stopFilePresent: boolean;
}

export type BudgetVerdict = { ok: true } | { ok: false; reason: string };

export function checkBudget(s: BudgetState, l: AriseConfig["limits"]): BudgetVerdict {
  if (s.stopFilePresent) return { ok: false, reason: "STOP file present" };
  if (s.dayCostUsd >= l.maxCostPerDayUsd) return { ok: false, reason: "daily cost cap reached" };
  if (s.questCostUsd >= l.maxCostPerQuestUsd) return { ok: false, reason: "quest cost cap reached" };
  if (s.questMinutes >= l.maxMinutes) return { ok: false, reason: "quest time limit reached" };
  if (s.fixLoops > l.maxFixLoops) return { ok: false, reason: "fix loop limit exceeded" };
  return { ok: true };
}
