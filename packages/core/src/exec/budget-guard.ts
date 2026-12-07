import { PolicyError } from "../fsm/errors.js";
import type { EngineDeps } from "./deps.js";
import { budgetReason } from "./limits.js";

export function guardBudget(d: EngineDeps, questId: string, allowWaiting = false): void {
  const quest = d.store.quests.must(questId);
  if (quest.needs_human && !allowWaiting) throw new PolicyError(quest.needs_human_reason ?? "needs human", true);
  const reason = budgetReason(d, questId);
  if (reason !== null) throw new PolicyError(reason, true);
}
