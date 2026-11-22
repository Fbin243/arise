import type { JobSpec, RunTrigger } from "@arise/core";
import type { QuestService } from "./quest-service.js";

export function createCronDispatch(engine: QuestService): (job: JobSpec, trigger: RunTrigger, runId: string) => void {
  return (job, trigger, runId) => {
    if (engine.store.triggers.get(`cron:${job.id}`) === undefined) throw new Error(`cron trigger cron:${job.id} is not compiled`);
    const iso = new Date().toISOString();
    const repo = job.repoId === undefined ? undefined : engine.config.repos.get(job.repoId);
    const stored = engine.store.events.add({
      name: `cron.${job.id}`,
      payload: {
        job: job.id,
        key: job.key,
        trigger,
        runId,
        date: iso.slice(0, 10),
        time: iso,
        repo: repo?.name ?? "",
        title: `${job.id} ${iso.slice(0, 10)}`,
      },
      source: `cron:${job.key}`,
    });
    if (stored === undefined) throw new Error("cron event was not stored");
  };
}
