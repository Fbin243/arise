import { API_VERSION, type Extension, type ProbeDefinition, type StepDefinition, type WebhookProvider, z } from "@arise/sdk";
import type { Layer } from "../registry/load.js";

export type ExtensionSource = "bundled" | "user" | "project";
export type ExtensionStatus = "active" | "disabled" | "invalid";

export interface Candidate {
  id: string;
  source: ExtensionSource;
  dir: string;
  def?: Extension;
  loadError?: string;
}

export interface LoadedExtension {
  id: string;
  source: ExtensionSource;
  dir: string;
  status: ExtensionStatus;
  problems: string[];
  def: Extension | undefined;
  config: unknown;
  rawConfig: Record<string, unknown>;
  enabled: boolean;
}

export interface KindSets {
  steps: ReadonlySet<string>;
  probes: ReadonlySet<string>;
  events: ReadonlySet<string>;
  providers: ReadonlySet<string>;
  explain(category: string, id: string): string;
  stepOptions(kind: string, options: Record<string, unknown>): string[];
  probeOptions(probe: string, options: Record<string, unknown>): string[];
}

const ID = /^[a-z][a-z0-9-]*$/;

function isSchema(v: unknown): boolean {
  return typeof v === "object" && v !== null && typeof (v as { safeParse?: unknown }).safeParse === "function";
}

function checkNamespaced(ext: Extension, category: string, ids: string[], problems: string[]): void {
  for (const id of ids) {
    if (!id.startsWith(`${ext.id}.`) || id.length <= ext.id.length + 1) {
      problems.push(`${category} "${id}" must be namespaced "${ext.id}.<name>"`);
    }
  }
}

function checkSteps(ext: Extension, problems: string[]): void {
  const steps = ext.steps ?? {};
  checkNamespaced(ext, "step", Object.keys(steps), problems);
  for (const [id, s] of Object.entries(steps)) {
    if (!isSchema(s.schema)) problems.push(`step "${id}" has no valid schema`);
    if (typeof s.run !== "function") problems.push(`step "${id}" has no run function`);
  }
}

function checkProbes(ext: Extension, problems: string[]): void {
  const probes = ext.probes ?? {};
  checkNamespaced(ext, "probe", Object.keys(probes), problems);
  for (const [id, p] of Object.entries(probes)) {
    if (!isSchema(p.schema)) problems.push(`probe "${id}" has no valid schema`);
    if (typeof p.run !== "function") problems.push(`probe "${id}" has no run function`);
  }
}

function checkRest(ext: Extension, problems: string[]): void {
  const events = ext.events ?? {};
  checkNamespaced(ext, "event", Object.keys(events), problems);
  for (const [id, schema] of Object.entries(events)) if (!isSchema(schema)) problems.push(`event "${id}" has no valid payload schema`);
  const hooks = ext.webhooks ?? {};
  checkNamespaced(ext, "webhook provider", Object.keys(hooks), problems);
  for (const [id, h] of Object.entries(hooks))
    if (typeof h.parse !== "function") problems.push(`webhook provider "${id}" has no parse function`);
  const shared = Object.keys(ext.steps ?? {}).filter((id) => id in (ext.probes ?? {}) || id in events);
  for (const id of shared) problems.push(`duplicate id "${id}" used by more than one contribution`);
  if (ext.setup !== undefined && typeof ext.setup !== "function") problems.push("setup must be a function");
}

export function validateExtension(
  ext: Extension,
  opts: { dirName: string | undefined; env: (name: string) => string | undefined; rawConfig: Record<string, unknown> },
): { problems: string[]; config: unknown } {
  const problems: string[] = [];
  if (typeof ext.id !== "string" || !ID.test(ext.id)) problems.push(`id "${String(ext.id)}" must match ${ID.source}`);
  else if (opts.dirName !== undefined && ext.id !== opts.dirName)
    problems.push(`id "${ext.id}" must equal its directory name "${opts.dirName}"`);
  if (ext.apiVersion !== API_VERSION)
    problems.push(`apiVersion ${String(ext.apiVersion)} is not supported (host implements ${API_VERSION})`);
  checkSteps(ext, problems);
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

export class ExtensionSet {
  private readonly stepMap = new Map<string, { ext: LoadedExtension; def: StepDefinition }>();
  private readonly probeMap = new Map<string, { ext: LoadedExtension; def: ProbeDefinition }>();
  private readonly eventMap = new Map<string, { ext: LoadedExtension; schema: z.ZodTypeAny }>();
  private readonly providerMap = new Map<string, { ext: LoadedExtension; def: WebhookProvider }>();

  constructor(readonly list: LoadedExtension[]) {
    for (const ext of list) {
      if (ext.status !== "active" || ext.def === undefined) continue;
      for (const [id, def] of Object.entries(ext.def.steps ?? {})) this.stepMap.set(id, { ext, def });
      for (const [id, def] of Object.entries(ext.def.probes ?? {})) this.probeMap.set(id, { ext, def });
      for (const [id, schema] of Object.entries(ext.def.events ?? {})) this.eventMap.set(id, { ext, schema });
      for (const [id, def] of Object.entries(ext.def.webhooks ?? {})) this.providerMap.set(id, { ext, def });
    }
  }

  get active(): LoadedExtension[] {
    return this.list.filter((e) => e.status === "active");
  }

  get(id: string): LoadedExtension | undefined {
    return this.list.find((e) => e.id === id);
  }

  step(id: string): { ext: LoadedExtension; def: StepDefinition } | undefined {
    return this.stepMap.get(id);
  }

  probe(id: string): { ext: LoadedExtension; def: ProbeDefinition } | undefined {
    return this.probeMap.get(id);
  }

  event(id: string): { ext: LoadedExtension; schema: z.ZodTypeAny } | undefined {
    return this.eventMap.get(id);
  }

  provider(id: string): { ext: LoadedExtension; def: WebhookProvider } | undefined {
    return this.providerMap.get(id);
  }

  layers(): Layer[] {
    return this.active.filter((e) => e.dir !== "").map((e) => ({ dir: e.dir, source: e.source === "bundled" ? "builtin" : e.source }));
  }

  explain(category: string, id: string): string {
    const owner = id.includes(".") ? id.slice(0, id.indexOf(".")) : undefined;
    const base = `unknown ${category} "${id}"`;
    if (owner === undefined) return base;
    const ext = this.get(owner);
    if (ext === undefined) return `${base}: extension "${owner}" is not installed`;
    if (ext.status === "disabled") return `${base}: extension "${owner}" is disabled`;
    if (ext.status === "invalid") return `${base}: extension "${owner}" is invalid (${ext.problems.join("; ")})`;
    return base;
  }

  kindSets(): KindSets {
    return {
      steps: new Set(this.stepMap.keys()),
      probes: new Set(this.probeMap.keys()),
      events: new Set(this.eventMap.keys()),
      providers: new Set(this.providerMap.keys()),
      explain: (category, id) => this.explain(category, id),
      stepOptions: (kind, options) => issuesOf(this.stepMap.get(kind)?.def.schema, options),
      probeOptions: (probe, options) => issuesOf(this.probeMap.get(probe)?.def.schema, options),
    };
  }
}

export function buildSet(
  candidates: Candidate[],
  config: Record<string, Record<string, unknown>>,
  env: (name: string) => string | undefined,
): ExtensionSet {
  const byId = new Map<string, Candidate>();
  const seen = new Map<string, ExtensionSource>();
  const dups = new Set<string>();
  for (const c of candidates) {
    if (seen.get(c.id) === c.source) dups.add(c.id);
    seen.set(c.id, c.source);
    byId.set(c.id, c);
  }
  const list: LoadedExtension[] = [];
  for (const c of byId.values()) {
    const { enabled, rest } = splitConfig(config[c.id]);
    const base = { id: c.id, source: c.source, dir: c.dir, def: c.def, rawConfig: rest, enabled };
    if (c.def === undefined) {
      list.push({ ...base, status: "invalid", problems: [c.loadError ?? "extension failed to load"], config: undefined });
      continue;
    }
    const checked = validateExtension(c.def, { dirName: c.dir === "" ? undefined : c.id, env, rawConfig: rest });
    const problems = dups.has(c.id) ? [`duplicate extension id "${c.id}"`, ...checked.problems] : checked.problems;
    const live: ExtensionStatus = enabled ? "active" : "disabled";
    const status: ExtensionStatus = problems.length > 0 ? "invalid" : live;
    list.push({ ...base, status, problems, config: checked.config });
  }
  return new ExtensionSet(list);
}
