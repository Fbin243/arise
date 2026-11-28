import type { AgentRuntime } from "@arise/sdk/ports";
import { RuntimeRegistry } from "@arise/core";

export function createRuntimeRegistry(opencode: AgentRuntime): RuntimeRegistry {
  return new RuntimeRegistry().register(opencode);
}
