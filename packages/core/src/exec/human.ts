import { ignoreFailure, type NotifyEvent } from "@arise/sdk/ports";
import type { EngineDeps } from "./deps.js";
import { budgetReason, limitsOf } from "./limits.js";

export interface LoopScope {
  step: string;
  outcome: string;
}

export async function notify(d: EngineDeps, questId: string, event: Omit<NotifyEvent, "questId">): Promise<void> {
  const quest = d.store.quests.must(questId);
  const deliver = event.deliver ?? d.pipelines.get(quest.pipeline)?.value.deliver ?? [];
  await d.channelSet.deliver(deliver, { questId, ...event, ...(deliver.length === 0 ? {} : { deliver }) });
}

export async function needsHuman(d: EngineDeps, questId: string, reason: string, actions: NotifyEvent["actions"]): Promise<void> {
  d.life.needsHuman(questId, reason);
  await ignoreFailure(
    notify(d, questId, { kind: "needs_human", text: reason, ...(actions === undefined ? {} : { actions }) }),
    (message) => {
      d.life.event(questId, "notify", message);
    },
  );
}

export async function block(d: EngineDeps, questId: string, reason: string): Promise<void> {
  await needsHuman(d, questId, reason, ["retry", "stop"]);
}

export async function bail(d: EngineDeps, questId: string): Promise<boolean> {
  if (d.store.quests.must(questId).needs_human) return true;
  const reason = budgetReason(d, questId);
  if (!reason) return false;
  await block(d, questId, reason);
  return true;
}

export async function bumpLoop(
  d: EngineDeps,
  questId: string,
  spec: { max: number; exhausted: string; scope?: LoopScope },
): Promise<boolean> {
  const total = d.life.bumpFixLoop(questId);
  const own = spec.scope === undefined ? 0 : d.life.machine.bumpLoop(questId, spec.scope.step, spec.scope.outcome);
  if ((spec.scope === undefined ? total : own) <= spec.max) return true;
  await block(d, questId, spec.exhausted);
  return false;
}

export function maxFixLoops(d: EngineDeps, questId: string): number {
  return limitsOf(d, questId).maxFixLoops;
}
