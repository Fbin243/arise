import { JOB_CRON, JOB_WATCH, STEP_WATCH, type CronOptions, type JobSpec, type WatchOptions } from "@arise/core";
import { cronJobs } from "./cron-jobs.js";
import { createCronDispatch } from "./cron-exec.js";
import type { QuestService } from "./quest-service.js";
import { findWatcher } from "./watch-defs.js";
import { createWatchExecutor } from "./watch-exec.js";

function cronDedupeKey(job: JobSpec): string {
  return `cron:${job.key}`;
}

export function cronOptions(engine: QuestService): CronOptions {
  return {
    list: () => cronJobs(engine.config),
    dispatch: createCronDispatch(engine),
    scheduleNext: (job, runAt) => {
      engine.worker.enqueue({ kind: JOB_CRON, payload: { key: job.key }, runAt, dedupeKey: cronDedupeKey(job) });
    },
    cancelNext: (job) => engine.store.jobs.removeByDedupe(cronDedupeKey(job)),
  };
}

export function watchOptions(engine: QuestService): WatchOptions {
  return {
    execute: createWatchExecutor(engine),
    active: (i) => {
      if (i.watcherId === STEP_WATCH) return true;
      const yaml = findWatcher(engine, i.watcherId, i.questId);
      if (yaml !== undefined) return yaml.entry.enabled;
      const q = i.questId === null ? undefined : engine.store.quests.get(i.questId);
      return (engine.config.runtimeFor(q)?.pipeline.actions ?? engine.config.baseActions).set.watcher(i.watcherId) !== undefined;
    },
    scheduleNext: (inst, runAt) => {
      engine.worker.enqueue({ kind: JOB_WATCH, payload: { instanceId: inst.id }, runAt, dedupeKey: `watch:${inst.id}` });
    },
  };
}
