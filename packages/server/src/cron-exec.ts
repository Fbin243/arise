import type { JobSpec, RunTrigger } from "@arise/core";
import type { Engine } from "./engine.js";

export function createCronDispatch(engine: Engine): (job: JobSpec, trigger: RunTrigger, runId: string) => void {
  return (job, trigger, runId) => {
    if (engine.store.triggers.get(`cron:${job.id}`) === undefined) throw new Error(`cron trigger cron:${job.id} is not compiled`);
    const iso = new Date().toISOString();
    const repo = job.repoId === undefined ? undefined : engine.repos.get(job.repoId);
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
