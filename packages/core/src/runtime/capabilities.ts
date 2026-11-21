import type { RuntimeCapabilities } from "@arise/sdk/ports";
import { FULL_RUNTIME_CAPS, LLM_RUNTIME_CAPS } from "@arise/sdk/ports";
import type { Agent } from "../registry/schemas/agent.js";
import type { Registries } from "../registry/load.js";

export const BUILTIN_RUNTIME_CAPS: Record<string, RuntimeCapabilities> = {
  opencode: FULL_RUNTIME_CAPS,
  llm: LLM_RUNTIME_CAPS,
};

export type RuntimeNeed = keyof RuntimeCapabilities;

export function capsOfRuntime(r: Registries, runtimeId: string): RuntimeCapabilities | undefined {
  const builtin = BUILTIN_RUNTIME_CAPS[runtimeId];
  if (builtin !== undefined) return builtin;
  const entry = r.runtimes.get(runtimeId);
  if (entry === undefined || !entry.enabled) return undefined;
  return entry.value.capabilities;
}

export function needsOfAgent(agent: Agent): RuntimeNeed[] {
  const needs: RuntimeNeed[] = [];
  if (agent.mcps.length > 0) needs.push("mcp");
  if (agent.permissions.workspace === "write") needs.push("conversation");
  return needs;
}

export function runtimeProblems(agent: Agent, caps: RuntimeCapabilities | undefined): string[] {
  if (caps === undefined) return [`unknown runtime "${agent.runtime}"`];
  return needsOfAgent(agent).flatMap((need) =>
    caps[need] ? [] : [`runtime ${agent.runtime} does not support ${need} (required by agent ${agent.id})`],
  );
}
