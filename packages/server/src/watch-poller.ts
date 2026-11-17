import type { Engine } from "./engine.js";

const DEFAULT_INTERVAL_SEC = 60;

export function dueWaits(engine: Engine, now: number, last: ReadonlyMap<string, number> = new Map()): string[] {
  const due: string[] = [];
  for (const q of engine.store.quests()) {
    if (q.merged || q.terminated || q.needs_human) continue;
    const rt = engine.repos.get(q.repo_id);
    const def = rt?.pipeline.registries.pipelines.get(q.pipeline)?.value;
    if (rt === undefined || def === undefined) continue;
    const waiting = new Map(engine.store.steps(q.id).map((s) => [s.step_id, s]));
    for (const step of def.steps) {
      const row = waiting.get(step.id);
      if (step.kind !== "wait" || row?.status !== "wait") continue;
      const intervals = step.watchers.map((w) => rt.pipeline.registries.watchers.get(w)?.value.intervalSec ?? DEFAULT_INTERVAL_SEC);
      const interval = intervals.length > 0 ? Math.min(...intervals) : DEFAULT_INTERVAL_SEC;
      if (now - Math.max(row.updated_at, last.get(q.id) ?? 0) >= interval * 1000) {
        due.push(q.id);
        break;
      }
    }
  }
  return due;
}

export async function pollDue(engine: Engine, last: Map<string, number>, now = Date.now()): Promise<string[]> {
  const due = dueWaits(engine, now, last);
  for (const id of due) {
    last.set(id, now);
    const rt = engine.runtimeOf(id);
    await rt.dispatcher.reconcileOne(id);
  }
  return due;
}
