import {
  type BackgroundSpec,
  type CronJob,
  type Entry,
  type JobParam,
  DEFAULT_WATCH_EVERY,
  cadenceOf,
  isTemplate,
  parseDuration,
  resolveParams,
  ttlOf,
} from "@arise/core";
import type { Engine } from "./engine.js";

export interface WatchDef {
  id: string;
  description: string;
  run: string;
  args: string[];
  env: Record<string, string>;
  timeoutSec: number;
  params: JobParam[];
  deliver: string[];
  every: string;
  ttlMin: number;
  background: CronJob["instances"];
}

export function watchDef(job: CronJob): WatchDef | undefined {
  if (job.action.kind !== "script") return undefined;
  const { run, args, env, timeoutSec } = job.action;
  return {
    id: job.id,
    description: job.description,
    run,
    args,
    env,
    timeoutSec,
    params: job.params,
    deliver: job.deliver,
    every: cadenceOf(job),
    ttlMin: ttlOf(job),
    background: job.instances,
  };
}

export interface WatcherEntry {
  entry: Entry<CronJob>;
  def: WatchDef;
  repoId: string | null;
  repoName: string | null;
  problems: string[];
}

const FALLBACK_EVERY_MS = parseDuration(DEFAULT_WATCH_EVERY) ?? 60_000;

function aboutWatcher(id: string, problems: string[]): string[] {
  return problems.filter((p) => p.startsWith(`cron ${id}:`));
}

export function watcherEntries(engine: Engine): WatcherEntry[] {
  const out: WatcherEntry[] = [];
  const add = (entry: Entry<CronJob>, repoId: string | null, repoName: string | null, problems: string[]): void => {
    const def = isTemplate(entry.value) ? watchDef(entry.value) : undefined;
    if (def !== undefined) out.push({ entry, def, repoId, repoName, problems: aboutWatcher(entry.id, problems) });
  };
  for (const entry of engine.baseRegistries.cron.values()) add(entry, null, null, engine.baseProblems);
  for (const rt of engine.repos.values()) {
    for (const entry of rt.pipeline.registries.cron.values()) {
      if (entry.source === "project") add(entry, rt.id, rt.name, rt.problems);
    }
  }
  return out;
}

export function findWatcher(engine: Engine, id: string, questId?: string | null): WatcherEntry | undefined {
  const all = watcherEntries(engine);
  const repoId = questId === undefined || questId === null ? undefined : (engine.store.quests.get(questId)?.repo_id ?? undefined);
  const scoped = repoId === undefined ? undefined : all.find((w) => w.entry.id === id && w.repoId === repoId);
  return scoped ?? all.find((w) => w.entry.id === id && w.repoId === null) ?? all.find((w) => w.entry.id === id);
}

export function backgroundSpecs(engine: Engine): BackgroundSpec[] {
  const out: BackgroundSpec[] = [];
  for (const { entry, def } of watcherEntries(engine)) {
    if (!entry.enabled) continue;
    for (const b of def.background) {
      const resolved = resolveParams(def, b.params);
      if (!resolved.ok) continue;
      out.push({
        watcherId: def.id,
        params: resolved.params,
        everyMs: parseDuration(b.every ?? def.every) ?? FALLBACK_EVERY_MS,
      });
    }
  }
  return out;
}
