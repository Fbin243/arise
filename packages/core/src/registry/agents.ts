import type { AgentInfo } from "@arise/sdk/plugin";
import type { AgentOverride } from "./schemas/config.js";
import type { Registry } from "./load.js";
import { normalizeEntry } from "./normalize.js";
import { type Agent, AgentSchema } from "./schemas/agent.js";

export function aliasMap(agents: Registry<Agent>): Map<string, string> {
  const m = new Map<string, string>();
  for (const e of agents.values()) {
    m.set(e.id, e.id);
    for (const a of e.value.aliases) if (!m.has(a)) m.set(a, e.id);
  }
  return m;
}

export function resolveAgentId(agents: Registry<Agent>, ref: string): string | undefined {
  return aliasMap(agents).get(ref);
}

export function agentOf(agents: Registry<Agent>, ref: string): Agent | undefined {
  const id = resolveAgentId(agents, ref);
  const e = id === undefined ? undefined : agents.get(id);
  return e?.enabled ? e.value : undefined;
}

export function agentInfo(agents: Registry<Agent>, ref: string): AgentInfo | undefined {
  const agent = agentOf(agents, ref);
  if (agent === undefined) return undefined;
  return { id: agent.id, ...(agent.name === undefined ? {} : { name: agent.name }), model: agent.model, permissions: agent.permissions };
}

export function applyAgentOverrides(agents: Registry<Agent>, overrides: Record<string, AgentOverride>): Registry<Agent> {
  const out: Registry<Agent> = new Map([...agents].map(([k, v]) => [k, { ...v, value: { ...v.value } }]));
  const aliases = aliasMap(agents);
  for (const [key, over] of Object.entries(overrides)) {
    const id = aliases.get(key) ?? key;
    const prev = out.get(id);
    const { raw } = normalizeEntry("agents", { ...over });
    const merged = AgentSchema.safeParse({ ...(prev?.value ?? {}), ...raw, id });
    if (!merged.success) continue;
    const value: Agent = { ...merged.data, id };
    out.set(id, { id, source: "project", path: prev?.path ?? "config.yaml", enabled: value.enabled, value });
  }
  return out;
}
