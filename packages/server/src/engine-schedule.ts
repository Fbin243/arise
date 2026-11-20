import { JOB_CRON, JOB_WATCH, type CronOptions, type JobSpec, type WatchOptions } from "@arise/core";
import { cronJobs } from "./cron-jobs.js";
import { createCronDispatch } from "./cron-exec.js";
import type { Engine } from "./engine.js";
import { findWatcher } from "./watch-defs.js";
import { createWatchExecutor } from "./watch-exec.js";

export function cronOptions(engine: Engine): CronOptions {
  return {
    list: () => cronJobs(engine),
    dispatch: createCronDispatch(engine),
    scheduleNext: (job: JobSpec, runAt: number) => {
      engine.worker.enqueue({ kind: JOB_CRON, payload: { key: job.key }, runAt, dedupeKey: `cron:${job.key}` });
    },
  };
}

export function watchOptions(engine: Engine): WatchOptions {
  return {
    execute: createWatchExecutor(engine),
    active: (i) => {
      const yaml = findWatcher(engine, i.watcherId, i.questId);
      if (yaml !== undefined) return yaml.entry.enabled;
      const q = i.questId === null ? undefined : engine.store.quests.get(i.questId);
      return (engine.runtimeFor(q)?.pipeline.actions ?? engine.baseActions).set.watcher(i.watcherId) !== undefined;
    },
    scheduleNext: (inst, runAt) => {
      engine.worker.enqueue({ kind: JOB_WATCH, payload: { instanceId: inst.id }, runAt, dedupeKey: `watch:${inst.id}` });
    },
  };
}
