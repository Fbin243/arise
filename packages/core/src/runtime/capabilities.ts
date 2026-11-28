import type { RuntimeCapabilities } from "@arise/sdk/ports";
import { FULL_RUNTIME_CAPS } from "@arise/sdk/ports";
import type { Agent } from "../registry/schemas/agent.js";

export const BUILTIN_RUNTIME_CAPS: Record<string, RuntimeCapabilities> = {
  opencode: FULL_RUNTIME_CAPS,
};

export type RuntimeNeed = keyof RuntimeCapabilities;

export function capsOfRuntime(runtimeId: string): RuntimeCapabilities | undefined {
  return BUILTIN_RUNTIME_CAPS[runtimeId];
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
