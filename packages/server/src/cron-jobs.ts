import { type CronJob, isTemplate, type Entry, type JobSpec, warnRegistries } from "@arise/core";
import type { Engine } from "./engine.js";

export interface CronEntry {
  job: JobSpec;
  source: string;
  path: string;
  repoName: string | null;
  problems: string[];
  warnings: string[];
}

export function cronEntries(engine: Engine): CronEntry[] {
  const out: CronEntry[] = [];
  const spec = (e: Entry<CronJob>, repoId: string | undefined): JobSpec => ({
    key: repoId === undefined ? e.id : `${repoId}:${e.id}`,
    id: e.id,
    scheduleText: e.value.schedule,
    timezone: e.value.timezone,
    enabled: e.value.enabled,
    concurrency: e.value.concurrency,
    catchUp: e.value.catchUp,
    action: e.value.action,
    deliver: e.value.deliver,
    path: e.path,
    repoId,
    temp: undefined,
    template: isTemplate(e.value),
  });
  const about = (e: Entry<CronJob>, problems: string[]) => problems.filter((p) => p.startsWith(`cron ${e.id}:`));
  const baseWarnings = warnRegistries(engine.baseRegistries);
  for (const e of engine.baseRegistries.cron.values()) {
    out.push({
      job: spec(e, undefined),
      source: e.source,
      path: e.path,
      repoName: null,
      problems: about(e, engine.baseProblems),
      warnings: about(e, baseWarnings),
    });
  }
  for (const rt of engine.repos.values()) {
    const warnings = warnRegistries(rt.pipeline.registries);
    for (const e of rt.pipeline.registries.cron.values()) {
      if (e.source === "project")
        out.push({
          job: spec(e, rt.id),
          source: e.source,
          path: e.path,
          repoName: rt.name,
          problems: about(e, rt.problems),
          warnings: about(e, warnings),
        });
    }
  }
  return out;
}

export function cronJobs(engine: Engine): JobSpec[] {
  return cronEntries(engine).map((e) => e.job);
}

export function findCron(engine: Engine, ref: string): JobSpec | undefined {
  const jobs = [...cronJobs(engine), ...engine.cron.tempJobs()];
  return jobs.find((j) => j.key === ref) ?? jobs.find((j) => j.id === ref);
}
