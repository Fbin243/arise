import { JOB_CHILD_DONE, JOB_QUEST_CANCELLED } from "../jobs/kinds.js";
import type { Store } from "../store/index.js";
import type { QuestRow } from "../store/quests.js";

export const CHILD_GRACE_MS = 60_000;
const RETRY_MS = 1000;

export interface FlowRuntime {
  dispatcher: { busy(questId: string): boolean; advance(questId: string): Promise<void> };
  pipeline: { compensates(questId: string): boolean; compensate(questId: string): Promise<void>; dispose(questId: string): Promise<void> };
}

export interface FlowHost {
  store: Store;
  runtimeFor(quest: QuestRow | undefined): FlowRuntime | undefined;
  stop(questId: string, reason: string): Promise<void>;
}

function text(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];
  return typeof value === "string" ? value : undefined;
}

function active(row: QuestRow | undefined): row is QuestRow {
  return row !== undefined && row.completed === 0 && row.terminated === 0;
}

export async function onChildDone(host: FlowHost, payload: Record<string, unknown>): Promise<void> {
  const parent = text(payload, "questId");
  if (parent === undefined) return;
  const row = host.store.quests.get(parent);
  const runtime = host.runtimeFor(row);
  if (!active(row) || runtime === undefined) return;
  if (runtime.dispatcher.busy(parent)) {
    host.store.jobs.enqueue({ kind: JOB_CHILD_DONE, payload, runAt: Date.now() + RETRY_MS, dedupeKey: `child-done:${parent}` });
    return;
  }
  await runtime.dispatcher.advance(parent);
}

export async function onQuestStop(host: FlowHost, payload: Record<string, unknown>): Promise<void> {
  const questId = text(payload, "questId");
  if (questId === undefined || !active(host.store.quests.get(questId))) return;
  await host.stop(questId, text(payload, "reason") ?? "stopped by its parent");
}

export async function onQuestCancelled(host: FlowHost, payload: Record<string, unknown>, now: number = Date.now()): Promise<void> {
  const questId = text(payload, "questId");
  if (questId === undefined) return;
  const row = host.store.quests.get(questId);
  const runtime = host.runtimeFor(row);
  if (row === undefined || row.completed !== 0 || runtime === undefined || !runtime.pipeline.compensates(questId)) return;
  const since = typeof payload["since"] === "number" ? payload["since"] : now;
  const running = host.store.links.callChildrenOf(questId).some((child) => active(host.store.quests.get(child)));
  if (running && now - since < CHILD_GRACE_MS) {
    host.store.jobs.enqueue({
      kind: JOB_QUEST_CANCELLED,
      payload: { questId, since },
      runAt: now + RETRY_MS,
      dedupeKey: `cancelled:${questId}`,
    });
    return;
  }
  await runtime.pipeline.compensate(questId);
  await runtime.pipeline.dispose(questId);
}
