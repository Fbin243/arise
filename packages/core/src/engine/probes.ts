import type { EmittedEvent, ProbeContext } from "@arise/sdk/plugin";
import type { EngineDeps } from "./deps.js";

export type ProbeDeps = Pick<EngineDeps, "actions" | "store" | "bus" | "ports" | "env">;

export interface ProbeScope {
  questId?: string;
  repoPath?: string;
  source: string;
}

export interface ProbeRun {
  emitted: number;
  events: EmittedEvent[];
}

function questOf(d: ProbeDeps, questId: string): NonNullable<ProbeContext["quest"]> {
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

export async function runProbe(d: ProbeDeps, probeId: string, options: Record<string, unknown>, scope: ProbeScope): Promise<ProbeRun> {
  const entry = d.actions.set.probe(probeId);
  if (entry === undefined) throw new Error(d.actions.set.explain("probe", probeId));
  const events = await entry.def.run({
    options,
    config: entry.ext.config,
    ports: d.ports,
    env: d.env,
    repoPath: scope.repoPath,
    quest: scope.questId === undefined ? undefined : questOf(d, scope.questId),
    now: Date.now(),
  });
  let emitted = 0;
  for (const ev of events) {
    const done = d.bus.emit(ev.name, ev.payload, { source: scope.source, ...(ev.key === undefined ? {} : { key: ev.key }) });
    if (done !== undefined) emitted++;
  }
  return { emitted, events };
}
