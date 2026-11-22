import { parseDuration } from "../cron/schedule.js";
import { JOB_WATCH } from "../jobs/kinds.js";
import type { JobWorker } from "../jobs/worker.js";
import type { Store } from "../store/index.js";
import type { WatchService } from "../watch/service.js";
import type { WatchBind, WatchSpec } from "./deps.js";

export const STEP_WATCH = "quest.advance";

export function waitKey(questId: string, stepId: string): string {
  return `quest:${questId}:${stepId}`;
}

function stringParams(input: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(Object.entries(input).map(([key, value]) => [key, typeof value === "string" ? value : JSON.stringify(value)]));
}

export function bindWaitWatch(input: { store: Store; watches: WatchService; worker?: JobWorker; now?: () => number }): WatchBind {
  const now = input.now ?? Date.now;
  return {
    ensure: (spec: WatchSpec) => {
      const everyMs = parseDuration(spec.every) ?? 60_000;
      const key = waitKey(spec.questId, spec.stepId);
      const watcherId = spec.watcher ?? STEP_WATCH;
      const params = stringParams(spec.with);
      const previous = input.store.watches.byKey(key);
      if (previous !== undefined && (previous.watcherId !== watcherId || JSON.stringify(previous.params) !== JSON.stringify(params))) {
        input.store.watches.bindParameters(previous.id, watcherId, params);
      }
      const { instance } = input.watches.add({
        key,
        watcherId,
        params,
        origin: "agent",
        questId: spec.questId,
        everyMs,
      });
      input.watches.records.begin(instance.id, now());
      input.worker?.enqueue({
        kind: JOB_WATCH,
        payload: { instanceId: instance.id, questId: spec.questId, stepId: spec.stepId },
        runAt: now() + everyMs,
        dedupeKey: `watch:${instance.id}`,
      });
    },
    drop: (questId: string, stepId: string) => {
      const found = input.store.watches.byKey(waitKey(questId, stepId));
      if (found === undefined) return;
      input.watches.stop(found.id, "step left waiting");
      input.store.jobs.removeByDedupe(`watch:${found.id}`);
    },
  };
}
