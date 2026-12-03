import type { ActionDefinition } from "@arise/sdk/plugin";
import { ConfigError } from "../fsm/errors.js";
import { ModuleSet, type KindSets } from "../modules/set.js";
import { agentAction } from "./agent.js";
import { callAction } from "./call.js";
import { approvalAction } from "./approval.js";
import { notifyAction } from "./notify.js";
import { scriptAction } from "./script.js";
import { waitAction, waitResolveAction } from "./wait.js";
import { type EventDecl, loadEventDecls } from "../registry/event-files.js";
import type { Layer } from "../registry/load.js";
import { loadActionManifests } from "./manifests.js";
import { caps } from "@arise/sdk/plugin";
import { cronRunAction, emitAction, factsAction, startAction } from "./data.js";
import { optionProblems } from "../registry/options-validation.js";

export const CORE_ACTIONS: readonly ActionDefinition[] = [
  agentAction,
  scriptAction,
  waitAction,
  waitResolveAction,
  approvalAction,
  notifyAction,
  emitAction,
  factsAction,
  startAction,
  callAction,
  cronRunAction,
];

export interface ActionEntry {
  def: ActionDefinition;
  config: unknown;
  owner: string | undefined;
}

export class ActionRegistry {
  private readonly core = new Map(CORE_ACTIONS.map((a) => [a.id, a]));
  private readonly declared: Map<string, EventDecl>;

  constructor(
    readonly set: ModuleSet = new ModuleSet([]),
    layers: Layer[] = [],
    eventProblems?: string[],
  ) {
    for (const action of loadActionManifests(layers)) this.register(action);
    this.declared = loadEventDecls(layers, eventProblems);
  }

  eventDecl(name: string): EventDecl | undefined {
    return this.declared.get(name);
  }

  register(def: ActionDefinition): void {
    if (this.has(def.id)) throw new ConfigError(`duplicate action ${def.id}`);
    const available = new Set([...Object.values(caps).map((cap) => cap.id), "kernel"]);
    for (const cap of def.requires) {
      if (!available.has(cap.id)) throw new ConfigError(`action ${def.id}: unavailable capability ${cap.id}`);
    }
    this.core.set(def.id, def);
  }

  all(): ActionDefinition[] {
    return [...this.core.values(), ...this.set.active.flatMap((entry) => entry.def?.actions ?? [])];
  }

  has(id: string): boolean {
    return this.core.has(id) || this.set.action(id) !== undefined;
  }

  get(id: string): ActionEntry | undefined {
    const own = this.core.get(id);
    if (own !== undefined) return { def: own, config: undefined, owner: undefined };
    const entry = this.set.action(id);
    return entry === undefined ? undefined : { def: entry.def, config: entry.ext.config, owner: entry.ext.id };
  }

  must(id: string): ActionEntry {
    const entry = this.get(id);
    if (entry === undefined) throw new ConfigError(this.set.explain("action", id));
    return entry;
  }

  sets(): KindSets {
    const base = this.set.kindSets();
    return {
      ...base,
      actions: new Set([...this.core.keys(), ...base.actions]),
      events: new Set([...this.declared.keys(), ...base.events]),
      actionOptions: (id, options, deferTemplates) => {
        const own = this.core.get(id);
        return own === undefined ? base.actionOptions(id, options, deferTemplates) : optionProblems(own.options, options, deferTemplates);
      },
    };
  }
}
