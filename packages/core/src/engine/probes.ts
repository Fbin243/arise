import type { EmittedEvent, ProbeContext, StatusHint } from "@arise/sdk";
import type { EventBus } from "../bus.js";
import type { Store } from "../store.js";
import type { Ports } from "@arise/sdk";
import type { KindRegistry } from "./kind-registry.js";

export interface ProbeDeps {
  kinds: KindRegistry;
  store: Store;
  bus: EventBus;
  ports: Ports;
  env: (name: string) => string | undefined;
}

export interface ProbeScope {
  questId?: string;
  repoPath?: string;
  source: string;
}

export interface ProbeRun {
  emitted: number;
  events: EmittedEvent[];
}

export async function runProbe(d: ProbeDeps, probeId: string, options: Record<string, unknown>, scope: ProbeScope): Promise<ProbeRun> {
  const entry = d.kinds.set.probe(probeId);
  if (entry === undefined) throw new Error(d.kinds.set.explain("probe", probeId));
  const { questId } = scope;
  const quest: ProbeContext["quest"] =
    questId === undefined
      ? undefined
      : {
          id: questId,
          facts: {
            get: (key: string) => d.store.fact(questId, key),
            set: (key: string, value: unknown) => d.store.setFact(questId, key, value),
            remove: (key: string) => d.store.removeFact(questId, key),
            all: () => d.store.facts(questId),
          },
          hint: (hint: StatusHint | null) => {
            if (hint === null) d.store.removeFact(questId, "hint");
            else d.store.setFact(questId, "hint", hint);
          },
        };
  const events = await entry.def.run({
    options,
    config: entry.ext.config,
    ports: d.ports,
    env: d.env,
    repoPath: scope.repoPath,
    quest,
    now: Date.now(),
  });
  let emitted = 0;
  for (const ev of events) {
    const done = d.bus.emit(ev.name, ev.payload, { source: scope.source, ...(ev.key === undefined ? {} : { key: ev.key }) });
    if (done !== undefined) emitted++;
  }
  return { emitted, events };
}
