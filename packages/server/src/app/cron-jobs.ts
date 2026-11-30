import { type CronJob, isTemplate, type Entry, type JobSpec } from "@arise/core";
import { registryWarnings } from "./registry-warnings.js";
import type { ConfigRuntime } from "./config-runtime.js";

export interface CronEntry {
  job: JobSpec;
  source: string;
  path: string;
  repoName: string | null;
  problems: string[];
  warnings: string[];
}

export function cronEntries(config: ConfigRuntime): CronEntry[] {
  const out: CronEntry[] = [];
  const spec = (e: Entry<CronJob>, repoId: string | undefined): JobSpec => ({
    key: repoId === undefined ? e.id : `${repoId}:${e.id}`,
    id: e.id,
    scheduleText: e.value.schedule,
    timezone: e.value.timezone,
    enabled: e.value.enabled,
    concurrency: e.value.concurrency,
    catchUp: e.value.catchUp,
    then: e.value.then,
    deliver: e.value.deliver,
    path: e.path,
    repoId,
    template: isTemplate(e.value),
  });
  const about = (e: Entry<CronJob>, problems: string[]) => problems.filter((p) => p.startsWith(`cron ${e.id}:`));
  const baseWarnings = registryWarnings(config.baseRegistries);
  for (const e of config.baseRegistries.cron.values()) {
    out.push({
      job: spec(e, undefined),
      source: e.source,
      path: e.path,
      repoName: null,
      problems: about(e, config.baseProblems),
      warnings: about(e, baseWarnings),
    });
  }
  for (const rt of config.repos.values()) {
    const warnings = registryWarnings(rt.pipeline.registries);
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

export function cronJobs(config: ConfigRuntime): JobSpec[] {
  return cronEntries(config).map((e) => e.job);
}

export function findCron(config: ConfigRuntime, ref: string): JobSpec | undefined {
  const jobs = cronJobs(config);
  return jobs.find((j) => j.key === ref) ?? jobs.find((j) => j.id === ref);
}
