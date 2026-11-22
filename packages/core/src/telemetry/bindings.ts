import type { Store } from "../store/index.js";
import type { LogBindings } from "./types.js";

export function questBindings(store: Store, questId: string): LogBindings {
  const labels = store.labels.all(questId);
  return { quest_id: questId, ...(Object.keys(labels).length === 0 ? {} : { labels }) };
}

export function jobBindings(store: Store, job: { id: string; attempts: number; payload: Record<string, unknown> }): LogBindings {
  const questId = job.payload["questId"];
  const quest = typeof questId === "string" ? questBindings(store, questId) : {};
  return { ...quest, job_id: job.id, attempt: job.attempts };
}
