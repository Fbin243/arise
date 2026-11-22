import {
  type BackgroundSpec,
  type CronJob,
  type Entry,
  type JobParam,
  type WatcherFile,
  DEFAULT_WATCH_EVERY,
  cadenceOf,
  isTemplate,
  parseDuration,
  resolveParams,
  ttlOf,
} from "@arise/core";
import { originOf } from "../packs/registry.js";
import type { QuestService } from "./quest-service.js";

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

function textOf(v: Record<string, unknown>, key: string): string | undefined {
  const value = v[key];
  return typeof value === "string" ? value : undefined;
}

function stringsOf(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function envOf(v: unknown): Record<string, string> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (typeof x === "string" ? [[k, x]] : [])));
}

export function watchDef(job: CronJob): WatchDef | undefined {
  if (job.then.uses !== "script") return undefined;
  const options = job.then.with;
  const run = textOf(options, "run");
  if (run === undefined) return undefined;
  return {
    id: job.id,
    description: job.description,
    run,
    args: stringsOf(options["args"]),
    env: envOf(options["env"]),
    timeoutSec: typeof options["timeoutSec"] === "number" ? options["timeoutSec"] : 300,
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

export function watcherEntries(engine: QuestService): WatcherEntry[] {
  const out: WatcherEntry[] = [];
  const add = (entry: Entry<CronJob>, repoId: string | null, repoName: string | null, problems: string[]): void => {
    const def = isTemplate(entry.value) ? watchDef(entry.value) : undefined;
    if (def !== undefined) out.push({ entry, def, repoId, repoName, problems: aboutWatcher(entry.id, problems) });
  };
  for (const entry of engine.config.baseRegistries.cron.values()) add(entry, null, null, engine.config.baseProblems);
  for (const rt of engine.config.repos.values()) {
    for (const entry of rt.pipeline.registries.cron.values()) {
      if (entry.source === "project") add(entry, rt.id, rt.name, rt.problems);
    }
  }
  const addFile = (entry: Entry<WatcherFile>, repoId: string | null, repoName: string | null, problems: string[]): void => {
    const def = fromWatcherFile(entry.value);
    out.push({ entry: cronEntry(entry, def), def, repoId, repoName, problems: problems.filter((p) => p.includes(entry.id)) });
  };
  for (const entry of engine.config.baseRegistries.watchers.values()) addFile(entry, null, null, engine.config.baseProblems);
  for (const rt of engine.config.repos.values()) {
    for (const entry of rt.pipeline.registries.watchers.values()) {
      if (entry.source === "project") addFile(entry, rt.id, rt.name, rt.problems);
    }
  }
  return out;
}

function fromWatcherFile(file: WatcherFile): WatchDef {
  return {
    id: file.id,
    description: file.description,
    run: file.run,
    args: [],
    env: {},
    timeoutSec: 300,
    params: file.params,
    deliver: file.deliver,
    every: file.every ?? DEFAULT_WATCH_EVERY,
    ttlMin: file.ttlMin ?? 120,
    background: file.instances,
  };
}

function cronEntry(entry: Entry<WatcherFile>, def: WatchDef): Entry<CronJob> {
  return {
    ...entry,
    value: {
      id: def.id,
      description: def.description,
      timezone: undefined,
      then: { uses: "script", with: { run: def.run } },
      enabled: entry.enabled,
      concurrency: "skip",
      catchUp: false,
      deliver: def.deliver,
      params: def.params,
      instances: def.background,
      ttlMin: def.ttlMin,
      schedule: `every ${def.every}`,
    },
  };
}

function shortMatch(all: WatcherEntry[], id: string): WatcherEntry | undefined {
  const found = all.filter((w) => originOf(w.entry)?.short === id);
  const [only] = found;
  return found.length === 1 ? only : undefined;
}

export function findWatcher(engine: QuestService, id: string, questId?: string | null): WatcherEntry | undefined {
  const all = watcherEntries(engine);
  const repoId = questId === undefined || questId === null ? undefined : (engine.store.quests.get(questId)?.repo_id ?? undefined);
  const registry = repoId === undefined ? engine.config.baseRegistries : engine.config.repos.get(repoId)?.pipeline.registries;
  const canonical = registry?.watchers.get(id)?.id ?? registry?.cron.get(id)?.id ?? id;
  const scoped = repoId === undefined ? [] : all.filter((w) => w.repoId === repoId);
  const base = all.filter((w) => w.repoId === null);
  return (
    scoped.find((w) => w.entry.id === canonical) ??
    base.find((w) => w.entry.id === canonical) ??
    shortMatch(scoped, id) ??
    shortMatch(base, id)
  );
}

export function backgroundSpecs(engine: QuestService): BackgroundSpec[] {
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
