import { API_VERSION, type ActionDefinition, type Module, type ProbeDefinition, type WebhookParser, caps, z } from "@arise/sdk/plugin";
import type { Layer } from "../registry/load.js";

export type IntegrationSource = "builtin";
export type IntegrationStatus = "active" | "disabled" | "invalid";

export interface Candidate {
  id: string;
  source: IntegrationSource;
  dir: string;
  def?: Module;
  loadError?: string;
}

export function candidateOf(def: Module, dir = ""): Candidate {
  return { id: def.id, source: "builtin", dir, def };
}

export interface LoadedIntegration {
  id: string;
  source: IntegrationSource;
  dir: string;
  status: IntegrationStatus;
  problems: string[];
  def: Module | undefined;
  config: unknown;
  rawConfig: Record<string, unknown>;
  enabled: boolean;
}

export interface KindSets {
  actions: ReadonlySet<string>;
  probes: ReadonlySet<string>;
  events: ReadonlySet<string>;
  providers: ReadonlySet<string>;
  explain(category: string, id: string): string;
  actionOptions(action: string, options: Record<string, unknown>): string[];
  probeOptions(probe: string, options: Record<string, unknown>): string[];
}

const ID = /^[a-z][a-z0-9-]*$/;

function isSchema(v: unknown): boolean {
  return typeof v === "object" && v !== null && typeof (v as { safeParse?: unknown }).safeParse === "function";
}

function checkNamespaced(ext: Module, category: string, ids: string[], problems: string[]): void {
  for (const id of ids) {
    if (!id.startsWith(`${ext.id}.`) || id.length <= ext.id.length + 1) {
      problems.push(`${category} "${id}" must be namespaced "${ext.id}.<name>"`);
    }
  }
}

const PUBLIC_CAPS: ReadonlySet<string> = new Set(Object.values(caps).map((c) => c.id));

function checkActions(ext: Module, problems: string[]): void {
  const actions = ext.actions ?? [];
  checkNamespaced(
    ext,
    "action",
    actions.map((a) => a.id),
    problems,
  );
  for (const a of actions) {
    if (!isSchema(a.options)) problems.push(`action "${a.id}" has no valid options schema`);
    if (typeof a.run !== "function") problems.push(`action "${a.id}" has no run function`);
    for (const cap of a.requires) if (!PUBLIC_CAPS.has(cap.id)) problems.push(`action "${a.id}" requires unknown capability "${cap.id}"`);
  }
}

function checkProbes(ext: Module, problems: string[]): void {
  const probes = ext.probes ?? {};
  checkNamespaced(ext, "probe", Object.keys(probes), problems);
  for (const [id, p] of Object.entries(probes)) {
    if (!isSchema(p.schema)) problems.push(`probe "${id}" has no valid schema`);
    if (typeof p.run !== "function") problems.push(`probe "${id}" has no run function`);
  }
}

function checkRest(ext: Module, problems: string[]): void {
  const events = ext.events ?? {};
  checkNamespaced(ext, "event", Object.keys(events), problems);
  for (const [id, schema] of Object.entries(events)) if (!isSchema(schema)) problems.push(`event "${id}" has no valid payload schema`);
  const hooks = ext.webhooks ?? {};
  checkNamespaced(ext, "webhook provider", Object.keys(hooks), problems);
  for (const [id, h] of Object.entries(hooks))
    if (typeof h.parse !== "function") problems.push(`webhook provider "${id}" has no parse function`);
  const shared = (ext.actions ?? []).map((a) => a.id).filter((id) => id in (ext.probes ?? {}) || id in events);
  for (const id of shared) problems.push(`duplicate id "${id}" used by more than one contribution`);
  if (ext.setup !== undefined && typeof ext.setup !== "function") problems.push("setup must be a function");
}

export function validateIntegration(
  ext: Module,
  opts: { env: (name: string) => string | undefined; rawConfig: Record<string, unknown> },
): { problems: string[]; config: unknown } {
  const problems: string[] = [];
  if (typeof ext.id !== "string" || !ID.test(ext.id)) problems.push(`id "${String(ext.id)}" must match ${ID.source}`);
  if (ext.apiVersion !== API_VERSION)
    problems.push(`apiVersion ${String(ext.apiVersion)} is not supported (host implements ${API_VERSION})`);
  checkActions(ext, problems);
  checkProbes(ext, problems);
  checkRest(ext, problems);
  const missing = (ext.requiredEnv ?? []).filter((k) => (opts.env(k) ?? "") === "");
  if (missing.length > 0) problems.push(`missing env: ${missing.join(", ")}`);
  const schema = ext.configSchema ?? z.object({}).passthrough();
  const parsed = isSchema(schema) ? schema.safeParse(opts.rawConfig) : undefined;
  if (parsed === undefined) problems.push("configSchema is not a valid schema");
  else if (!parsed.success) for (const i of parsed.error.issues) problems.push(`config ${i.path.join(".") || "(root)"}: ${i.message}`);
  return { problems, config: parsed?.success ? parsed.data : undefined };
}

export function splitConfig(entry: Record<string, unknown> | undefined): { enabled: boolean; rest: Record<string, unknown> } {
  const { enabled, ...rest } = entry ?? {};
  return { enabled: enabled !== false, rest };
}

function issuesOf(schema: z.ZodTypeAny | undefined, options: Record<string, unknown>): string[] {
  if (schema === undefined) return [];
  const r = schema.safeParse(options);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
}

export class IntegrationSet {
  private readonly actionMap = new Map<string, { ext: LoadedIntegration; def: ActionDefinition }>();
  private readonly probeMap = new Map<string, { ext: LoadedIntegration; def: ProbeDefinition }>();
  private readonly eventMap = new Map<string, { ext: LoadedIntegration; schema: z.ZodTypeAny }>();
  private readonly providerMap = new Map<string, { ext: LoadedIntegration; def: WebhookParser }>();

  constructor(readonly list: LoadedIntegration[]) {
    for (const ext of list) {
      if (ext.status !== "active" || ext.def === undefined) continue;
      for (const def of ext.def.actions ?? []) this.actionMap.set(def.id, { ext, def });
      for (const [id, def] of Object.entries(ext.def.probes ?? {})) this.probeMap.set(id, { ext, def });
      for (const [id, schema] of Object.entries(ext.def.events ?? {})) this.eventMap.set(id, { ext, schema });
      for (const [id, def] of Object.entries(ext.def.webhooks ?? {})) this.providerMap.set(id, { ext, def });
    }
  }

  get active(): LoadedIntegration[] {
    return this.list.filter((e) => e.status === "active");
  }

  get(id: string): LoadedIntegration | undefined {
    return this.list.find((e) => e.id === id);
  }

  action(id: string): { ext: LoadedIntegration; def: ActionDefinition } | undefined {
    return this.actionMap.get(id);
  }

  probe(id: string): { ext: LoadedIntegration; def: ProbeDefinition } | undefined {
    return this.probeMap.get(id);
  }

  event(id: string): { ext: LoadedIntegration; schema: z.ZodTypeAny } | undefined {
    return this.eventMap.get(id);
  }

  provider(id: string): { ext: LoadedIntegration; def: WebhookParser } | undefined {
    return this.providerMap.get(id);
  }

  layers(): Layer[] {
    return this.active.filter((e) => e.dir !== "").map((e) => ({ dir: e.dir, source: e.source }));
  }

  explain(category: string, id: string): string {
    const owner = id.includes(".") ? id.slice(0, id.indexOf(".")) : undefined;
    const base = `unknown ${category} "${id}"`;
    if (owner === undefined) return base;
    const ext = this.get(owner);
    if (ext === undefined) return `${base}: module "${owner}" is not installed`;
    if (ext.status === "disabled") return `${base}: module "${owner}" is disabled`;
    if (ext.status === "invalid") return `${base}: module "${owner}" is invalid (${ext.problems.join("; ")})`;
    return base;
  }

  kindSets(): KindSets {
    return {
      actions: new Set(this.actionMap.keys()),
      probes: new Set(this.probeMap.keys()),
      events: new Set(this.eventMap.keys()),
      providers: new Set(this.providerMap.keys()),
      explain: (category, id) => this.explain(category, id),
      actionOptions: (action, options) => issuesOf(this.actionMap.get(action)?.def.options, options),
      probeOptions: (probe, options) => issuesOf(this.probeMap.get(probe)?.def.schema, options),
    };
  }
}

export function buildSet(
  candidates: Candidate[],
  config: Record<string, Record<string, unknown>>,
  env: (name: string) => string | undefined,
): IntegrationSet {
  const byId = new Map<string, Candidate>();
  const seen = new Map<string, IntegrationSource>();
  const dups = new Set<string>();
  for (const c of candidates) {
    if (seen.get(c.id) === c.source) dups.add(c.id);
    seen.set(c.id, c.source);
    byId.set(c.id, c);
  }
  const list: LoadedIntegration[] = [];
  for (const c of byId.values()) {
    const { enabled, rest } = splitConfig(config[c.id]);
    const base = { id: c.id, source: c.source, dir: c.dir, def: c.def, rawConfig: rest, enabled };
    if (c.def === undefined) {
      list.push({ ...base, status: "invalid", problems: [c.loadError ?? "module failed to load"], config: undefined });
      continue;
    }
    const checked = validateIntegration(c.def, { env, rawConfig: rest });
    const problems = dups.has(c.id) ? [`duplicate module id "${c.id}"`, ...checked.problems] : checked.problems;
    const live: IntegrationStatus = enabled ? "active" : "disabled";
    const status: IntegrationStatus = problems.length > 0 ? "invalid" : live;
    list.push({ ...base, status, problems, config: checked.config });
  }
  return new IntegrationSet(list);
}
