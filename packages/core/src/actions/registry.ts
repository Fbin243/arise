import type { ActionDefinition } from "@arise/sdk/plugin";
import { ConfigError } from "../fsm/errors.js";
import { IntegrationSet, type KindSets } from "../integrations/set.js";
import { agentAction } from "./agent.js";
import { approvalAction } from "./approval.js";
import { notifyAction } from "./notify.js";
import { scriptAction } from "./script.js";
import { waitAction } from "./wait.js";
import type { Layer } from "../registry/load.js";
import { loadActionManifests } from "./manifests.js";
import { caps } from "@arise/sdk/plugin";
import { z } from "zod";
import { StepSchema } from "../registry/schemas.js";
import { cronRunAction, emitAction, factsAction, startAction } from "./data.js";

export const CORE_ACTIONS: readonly ActionDefinition[] = [
  agentAction,
  scriptAction,
  waitAction,
  approvalAction,
  notifyAction,
  emitAction,
  factsAction,
  startAction,
  cronRunAction,
];

export interface ActionEntry {
  def: ActionDefinition;
  config: unknown;
  owner: string | undefined;
}

function issuesOf(schema: ActionDefinition["options"], options: Record<string, unknown>): string[] {
  const r = schema.safeParse(options);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
}

export class ActionRegistry {
  private readonly core = new Map(CORE_ACTIONS.map((a) => [a.id, a]));

  constructor(
    readonly set: IntegrationSet = new IntegrationSet([]),
    layers: Layer[] = [],
  ) {
    for (const action of loadActionManifests(layers)) this.register(action);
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

  schema(): z.ZodType<unknown> {
    const [first, ...rest] = this.all().map((def) => StepSchema.extend({ uses: z.literal(def.id), with: def.options }));
    if (first === undefined) throw new ConfigError("no actions registered");
    return z.discriminatedUnion("uses", [first, ...rest]);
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
      actionOptions: (id, options) => {
        const own = this.core.get(id);
        return own === undefined ? base.actionOptions(id, options) : issuesOf(own.options, options);
      },
    };
  }
}
