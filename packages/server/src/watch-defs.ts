import { type BackgroundSpec, type Entry, type Watcher, parseDuration, resolveParams } from "@arise/core";
import type { Engine } from "./engine.js";

export interface WatcherEntry {
  entry: Entry<Watcher>;
  repoId: string | null;
  repoName: string | null;
  problems: string[];
}

const FALLBACK_EVERY_MS = 60_000;

function aboutWatcher(id: string, problems: string[]): string[] {
  return problems.filter((p) => p.startsWith(`watcher ${id}:`));
}

export function watcherEntries(engine: Engine): WatcherEntry[] {
  const out: WatcherEntry[] = [...engine.baseRegistries.watchers.values()].map((entry) => ({
    entry,
    repoId: null,
    repoName: null,
    problems: aboutWatcher(entry.id, engine.baseProblems),
  }));
  for (const rt of engine.repos.values()) {
    for (const entry of rt.pipeline.registries.watchers.values()) {
      if (entry.source === "project") out.push({ entry, repoId: rt.id, repoName: rt.name, problems: aboutWatcher(entry.id, rt.problems) });
    }
  }
  return out;
}

export function findWatcher(engine: Engine, id: string, questId?: string | null): WatcherEntry | undefined {
  const all = watcherEntries(engine);
  const repoId = questId === undefined || questId === null ? undefined : engine.store.quest(questId)?.repo_id;
  const scoped = repoId === undefined ? undefined : all.find((w) => w.entry.id === id && w.repoId === repoId);
  return scoped ?? all.find((w) => w.entry.id === id && w.repoId === null) ?? all.find((w) => w.entry.id === id);
}

export function backgroundSpecs(engine: Engine): BackgroundSpec[] {
  const out: BackgroundSpec[] = [];
  for (const { entry } of watcherEntries(engine)) {
    if (!entry.enabled) continue;
    const def = entry.value;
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
