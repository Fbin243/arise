import type { AgentOverride } from "../config.js";
import { type Layer, type Registries, type Registry, RegistryError, loadRegistriesUnchecked } from "./load.js";
import { type Bot, BotSchema, type PipelineDef, type Step, type Trigger } from "./schemas.js";

export interface KindSets {
  steps: ReadonlySet<string>;
  watchers: ReadonlySet<string>;
}

export function aliasMap(bots: Registry<Bot>): Map<string, string> {
  const m = new Map<string, string>();
  for (const e of bots.values()) {
    m.set(e.id, e.id);
    for (const a of e.value.aliases) if (!m.has(a)) m.set(a, e.id);
  }
  return m;
}

export function resolveBotId(bots: Registry<Bot>, ref: string): string | undefined {
  return aliasMap(bots).get(ref);
}

export function applyAgentOverrides(bots: Registry<Bot>, overrides: Record<string, AgentOverride>): Registry<Bot> {
  const out: Registry<Bot> = new Map([...bots].map(([k, v]) => [k, { ...v, value: { ...v.value } }]));
  const aliases = aliasMap(bots);
  for (const [key, over] of Object.entries(overrides)) {
    const id = aliases.get(key) ?? key;
    const prev = out.get(id);
    const merged = BotSchema.safeParse({ ...(prev?.value ?? {}), ...over, id });
    if (!merged.success) continue;
    out.set(id, { id, source: "project", path: prev?.path ?? "config.yaml", enabled: merged.data.enabled, value: merged.data });
  }
  return out;
}

function hasCycle(p: PipelineDef): boolean {
  const deps = new Map(p.steps.map((s) => [s.id, s.needs]));
  const state = new Map<string, number>();
  const visit = (id: string): boolean => {
    const st = state.get(id);
    if (st === 1) return true;
    if (st === 2) return false;
    state.set(id, 1);
    const found = (deps.get(id) ?? []).some(visit);
    state.set(id, 2);
    return found;
  };
  return p.steps.some((s) => visit(s.id));
}

function checkRefs<T>(where: string, kind: string, refs: string[], reg: Registry<T>, problems: string[]): void {
  for (const r of refs) {
    const e = reg.get(r);
    if (!e) problems.push(`${where}: unknown ${kind} "${r}"`);
    else if (!e.enabled) problems.push(`${where}: ${kind} "${r}" is disabled`);
  }
}

function checkBot(where: string, s: Step, r: Registries, aliases: Map<string, string>, problems: string[]): void {
  if ((s.kind === "agent" || s.kind === "plan") && s.bot === undefined) problems.push(`${where}: kind ${s.kind} needs a bot`);
  if (s.bot === undefined) return;
  const id = aliases.get(s.bot);
  if (id === undefined) problems.push(`${where}: unknown bot "${s.bot}"`);
  else if (!r.bots.get(id)?.enabled) problems.push(`${where}: bot "${s.bot}" is disabled`);
}

export function validatePipeline(p: PipelineDef, r: Registries, kinds?: KindSets): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const aliases = aliasMap(r.bots);
  for (const s of p.steps) {
    const where = `pipeline ${p.id} step ${s.id}`;
    if (ids.has(s.id)) problems.push(`${where}: duplicate step id`);
    if (s.kind === "pipeline") problems.push(`${where}: kind "pipeline" (sub-pipelines) is not supported yet`);
    else if (kinds !== undefined && !kinds.steps.has(s.kind)) problems.push(`${where}: unknown step kind "${s.kind}"`);
    ids.add(s.id);
    checkBot(where, s, r, aliases, problems);
    checkRefs(where, "skill", s.skills, r.skills, problems);
    checkRefs(where, "tool", s.tools, r.tools, problems);
    checkRefs(where, "mcp", s.mcps, r.mcps, problems);
    checkRefs(where, "watcher", s.watchers, r.watchers, problems);
  }
  for (const s of p.steps) {
    const where = `pipeline ${p.id} step ${s.id}`;
    for (const n of s.needs) if (!ids.has(n)) problems.push(`${where}: needs unknown step "${n}"`);
    for (const rule of [s.on.fail, s.on.changes]) {
      if (rule && !ids.has(rule.goto)) problems.push(`${where}: goto unknown step "${rule.goto}"`);
    }
  }
  if (p.steps.filter((s) => s.resume).length > 1) problems.push(`pipeline ${p.id}: more than one resume step`);
  if (hasCycle(p)) problems.push(`pipeline ${p.id}: needs form a cycle`);
  return problems;
}

export function validateTrigger(t: Trigger, r: Registries): string[] {
  const where = `trigger ${t.id}`;
  const problems: string[] = [];
  const p = r.pipelines.get(t.pipeline);
  if (!p) problems.push(`${where}: unknown pipeline "${t.pipeline}"`);
  else if (!p.enabled) problems.push(`${where}: pipeline "${t.pipeline}" is disabled`);
  if (t.kind === "schedule" && (t.cron ?? "").trim() === "") problems.push(`${where}: kind schedule needs cron`);
  if (t.kind === "webhook" && t.event === undefined) problems.push(`${where}: kind webhook needs event`);
  return problems;
}

export function validateRegistries(r: Registries, kinds?: KindSets): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  for (const e of r.bots.values()) {
    for (const a of e.value.aliases) {
      const owner = seen.get(a);
      if (owner !== undefined || (r.bots.has(a) && a !== e.id)) problems.push(`bot ${e.id}: alias "${a}" already used by ${owner ?? a}`);
      seen.set(a, e.id);
    }
    const where = `bot ${e.id}`;
    checkRefs(where, "skill", e.value.skills, r.skills, problems);
    checkRefs(where, "tool", e.value.tools, r.tools, problems);
    checkRefs(where, "mcp", e.value.mcps, r.mcps, problems);
  }
  for (const e of r.pipelines.values()) if (e.enabled) problems.push(...validatePipeline(e.value, r, kinds));
  for (const e of r.triggers.values()) if (e.enabled) problems.push(...validateTrigger(e.value, r));
  if (kinds !== undefined) {
    for (const e of r.watchers.values()) {
      if (!kinds.watchers.has(e.value.kind)) problems.push(`watcher ${e.id}: unknown watcher kind "${e.value.kind}"`);
    }
  }
  return problems;
}

export function loadRegistries(layers: Layer[], overrides: Record<string, AgentOverride> = {}, kinds?: KindSets): Registries {
  const { registries, problems } = loadRegistriesUnchecked(layers);
  const merged = { ...registries, bots: applyAgentOverrides(registries.bots, overrides) };
  const all = [...problems, ...validateRegistries(merged, kinds)];
  if (all.length > 0) throw new RegistryError(all);
  return merged;
}
