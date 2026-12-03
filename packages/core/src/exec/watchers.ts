import { repoScope } from "../bus.js";
import type { EmittedEvent, WatcherInput } from "@arise/sdk/plugin";
import type { EngineDeps } from "./deps.js";

export type WatcherDeps = Pick<EngineDeps, "actions" | "store" | "bus" | "ports" | "env">;

export interface WatcherScope {
  questId?: string;
  repoPath?: string;
  source: string;
  state?: Record<string, unknown>;
}

export interface WatcherRun {
  emitted: number;
  events: EmittedEvent[];
  state: Record<string, unknown>;
}

function questOf(d: WatcherDeps, questId: string): NonNullable<WatcherInput["quest"]> {
  return {
    id: questId,
    facts: {
      get: (key) => d.store.facts.get(questId, key),
      set: (key, value) => d.store.facts.set(questId, key, value),
      remove: (key) => d.store.facts.remove(questId, key),
      all: () => d.store.facts.all(questId),
    },
    hint: (hint) => {
      d.store.stepState.setHint(questId, hint);
    },
  };
}

export async function runWatcher(
  d: WatcherDeps,
  watcherId: string,
  params: Record<string, unknown>,
  scope: WatcherScope,
): Promise<WatcherRun> {
  const entry = d.actions.set.watcher(watcherId);
  if (entry === undefined) throw new Error(d.actions.set.explain("watcher", watcherId));
  const out = await entry.def.run({
    protocol: "watch",
    params,
    state: scope.state ?? {},
    config: entry.ext.config,
    ports: d.ports,
    env: d.env,
    repoPath: scope.repoPath,
    quest: scope.questId === undefined ? undefined : questOf(d, scope.questId),
    now: Date.now(),
    eventKeys: (name, prefix, labels) => (Object.hasOwn(entry.ext.def?.events ?? {}, name) ? d.store.eventKeys(name, prefix, labels) : []),
  });
  let emitted = 0;
  for (const ev of out.events) {
    const done = d.bus.emit(ev.name, ev.payload, {
      source: scope.source,
      ...repoScope(scope.questId === undefined ? undefined : d.store.quests.get(scope.questId)?.repo_id),
      ...(ev.key === undefined ? {} : { key: ev.key }),
      ...(ev.keyLabel === undefined ? {} : { keyLabel: ev.keyLabel }),
    });
    if (done !== undefined) emitted++;
  }
  return { emitted, events: out.events, state: out.state };
}
