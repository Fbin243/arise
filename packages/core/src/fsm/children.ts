import { JOB_QUEST_STOP } from "../jobs/kinds.js";
import type { Store } from "../store/index.js";

export const CHILD_MARKS = ["call", "map"] as const;

export function stopChildren(store: Store, questId: string, stepId: string, now: number): void {
  for (const child of store.links.callChildren(questId, stepId)) {
    const row = store.quests.get(child);
    if (row === undefined || row.completed || row.terminated) continue;
    store.jobs.enqueue({
      kind: JOB_QUEST_STOP,
      payload: { questId: child, reason: `step ${stepId} of parent quest ${questId.slice(0, 8)} no longer needs it` },
      runAt: now,
      dedupeKey: `stop:${child}`,
    });
  }
  store.stepState.clearMarks(questId, stepId, CHILD_MARKS);
}
