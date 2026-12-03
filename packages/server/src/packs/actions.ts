import { isDeepStrictEqual } from "node:util";
import { ActionRegistry, CORE_ACTIONS, type EventDecl, type KindSets, type Layer, ModuleSet } from "@arise/core";
import type { ActionDefinition } from "@arise/sdk/plugin";
import { type LoadedPack, tierRank } from "./discover.js";
import type { Ambiguity } from "./layered.js";
import { BuiltinReferences } from "./builtin-references.js";

const CORE_IDS = new Set(CORE_ACTIONS.map((action) => action.id));

interface PackContribution {
  pack: LoadedPack;
  actions: ActionDefinition[];
  events: Map<string, EventDecl>;
}

export interface ActionLoad {
  contributions: PackContribution[];
  problems: string[];
}

export function loadContributions(packs: readonly LoadedPack[], eventProblems?: string[]): ActionLoad {
  const contributions: PackContribution[] = [];
  const problems: string[] = [];
  for (const pack of packs) {
    if (!pack.enabled) continue;
    try {
      const probe = new ActionRegistry(new ModuleSet([]), [{ dir: pack.dir, source: pack.tier }], eventProblems);
      const actions = probe.all().filter((action) => !CORE_IDS.has(action.id));
      const events = new Map<string, EventDecl>();
      for (const name of probe.sets().events) {
        const decl = probe.eventDecl(name);
        if (decl !== undefined) events.set(name, decl);
      }
      contributions.push({ pack, actions, events });
    } catch (error) {
      problems.push(`pack ${pack.id}@${pack.version}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { contributions, problems };
}

export class PackActions extends ActionRegistry {
  readonly ambiguous: Ambiguity[] = [];
  readonly problems: string[] = [];
  private readonly packEvents = new Map<string, EventDecl>();
  private readonly references = new Map<string, string>();

  constructor(set: ModuleSet, layers: Layer[], load: ActionLoad, eventProblems?: string[]) {
    super(
      new BuiltinReferences(
        set,
        load.contributions.map((contribution) => contribution.pack),
      ),
      layers,
      eventProblems,
    );
    const overrides = new ActionRegistry(
      new ModuleSet([]),
      layers.filter((layer) => layer.source !== "builtin"),
    );
    const userIds = new Set(
      overrides
        .all()
        .filter((action) => !CORE_IDS.has(action.id))
        .map((action) => action.id),
    );
    this.problems.push(...load.problems);
    const wanted = new Map<string, Array<{ full: string; tier: LoadedPack["tier"] }>>();
    for (const { pack, actions, events } of load.contributions) {
      for (const action of actions) {
        const full = `${pack.id}:${action.id}`;
        this.register({ ...action, id: full });
        if (userIds.has(action.id)) this.references.set(full, action.id);
        wanted.set(action.id, [...(wanted.get(action.id) ?? []), { full, tier: pack.tier }]);
      }
      this.addEvents(pack.id, events);
      const module = set.active.find((entry) => entry.dir === pack.dir);
      for (const action of module?.def?.actions ?? []) this.references.set(`${pack.id}:${action.id}`, action.id);
    }
    for (const [short, refs] of wanted) this.alias(short, refs, userIds);
  }

  override get(id: string): ReturnType<ActionRegistry["get"]> {
    return super.get(this.references?.get(id) ?? id);
  }

  override has(id: string): boolean {
    return super.has(this.references?.get(id) ?? id);
  }

  private addEvents(packId: string, events: ReadonlyMap<string, EventDecl>): void {
    for (const [name, decl] of events) {
      const known = this.packEvents.get(name);
      if (known === undefined) this.packEvents.set(name, decl);
      else if (!isDeepStrictEqual(known.definition, decl.definition)) {
        this.problems.push(`event ${name} is declared differently by more than one pack (${packId})`);
      }
    }
  }

  private alias(short: string, refs: ReadonlyArray<{ full: string; tier: LoadedPack["tier"] }>, userIds: ReadonlySet<string>): void {
    if (CORE_IDS.has(short) || userIds.has(short)) return;
    const top = Math.max(...refs.map((ref) => tierRank(ref.tier)));
    const best = refs.filter((ref) => tierRank(ref.tier) === top);
    const [only] = best;
    const def = only === undefined ? undefined : this.get(only.full)?.def;
    if (best.length === 1 && def !== undefined && only !== undefined) this.references.set(short, only.full);
    else this.ambiguous.push({ kind: "action", short, ids: best.map((ref) => ref.full).sort() });
  }

  override eventDecl(name: string): EventDecl | undefined {
    return super.eventDecl(name) ?? this.packEvents.get(name);
  }

  override sets(): KindSets {
    const base = super.sets();
    return {
      ...base,
      actions: new Set([...base.actions, ...this.references.keys()]),
      events: new Set([...base.events, ...this.packEvents.keys()]),
      actionOptions: (id, options, deferTemplates) => base.actionOptions(this.references.get(id) ?? id, options, deferTemplates),
    };
  }
}
