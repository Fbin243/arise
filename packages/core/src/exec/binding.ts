import type { AgentBinding } from "@arise/sdk/ports";
import type { Registries, Registry } from "../registry/load.js";
import type { Agent } from "../registry/schemas/agent.js";

export type BindingRegistries = Pick<Registries, "skills" | "tools" | "mcps">;

export interface StepBindings {
  skills: string[];
  tools: string[];
  mcps: string[];
}

export function mergeIds(base: readonly string[], extra: readonly string[]): string[] {
  return [...new Set([...base, ...extra])];
}

function pick<T>(kind: string, reg: Registry<T>, ids: string[]): T[] {
  return ids.map((id) => {
    const e = reg.get(id);
    if (!e) throw new Error(`unknown ${kind} ${id}`);
    if (!e.enabled) throw new Error(`${kind} ${id} is disabled`);
    return e.value;
  });
}

function enabledFlags(flags: Record<string, boolean>): string[] {
  return Object.entries(flags).flatMap(([id, on]) => (on ? [id] : []));
}

export function bindingIds(agent: Agent, step?: StepBindings): StepBindings {
  return {
    skills: mergeIds(agent.skills, step?.skills ?? []),
    tools: mergeIds(enabledFlags(agent.runtimeOptions.opencode.tools), step?.tools ?? []),
    mcps: mergeIds(agent.mcps, step?.mcps ?? []),
  };
}

export function resolveBinding(r: BindingRegistries, agent: Agent, step?: StepBindings): AgentBinding {
  const ids = bindingIds(agent, step);
  const toolIds = ids.tools.filter((id) => r.tools.has(id));
  const skills = ids.skills.map((id) => {
    const e = r.skills.get(id);
    if (!e) throw new Error(`unknown skill ${id}`);
    if (!e.enabled) throw new Error(`skill ${id} is disabled`);
    return { id, description: e.value.description, body: e.value.body, path: e.path };
  });
  const tools = pick("tool", r.tools, toolIds).map((t) => ({
    id: t.id,
    description: t.description,
    command: t.command,
    args: [...t.args],
    env: { ...t.env },
  }));
  const mcps = pick("mcp", r.mcps, ids.mcps).map((m) => ({
    id: m.id,
    description: m.description,
    ...(m.command === undefined ? {} : { command: m.command }),
    args: [...m.args],
    ...(m.url === undefined ? {} : { url: m.url }),
    env: { ...m.env },
    headers: { ...m.headers },
  }));
  return { system: agent.system, permissions: agent.permissions, skills, tools, mcps };
}

function toolLine(t: AgentBinding["tools"][number]): string {
  const cmd = [t.command, ...t.args].join(" ");
  return `- ${t.id}: ${t.description || "no description"}\n  run: \`${cmd}\``;
}

export function renderSystem(b: AgentBinding): string {
  const parts: string[] = [];
  if (b.system.trim() !== "") parts.push(b.system.trim());
  for (const s of b.skills) parts.push(`## Skill: ${s.id}\n${s.description ? `${s.description}\n\n` : ""}${s.body}`.trim());
  if (b.tools.length > 0) parts.push(`## Tools\nRun these shell tools when useful:\n${b.tools.map(toolLine).join("\n")}`);
  if (b.mcps.length > 0) parts.push(`## MCP servers\n${b.mcps.map((m) => `- ${m.id}: ${m.description || "attached"}`).join("\n")}`);
  return parts.join("\n\n");
}
