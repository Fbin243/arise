import type { OpenCodeRuntime } from "@arise/adapters";
import { type Agent, type Registries, resolveBinding } from "@arise/core";

type Profile = Parameters<OpenCodeRuntime["configure"]>[0][number];

function profileOf(registry: Registries, value: Agent, warn: (message: string) => void): Profile | undefined {
  try {
    return {
      id: value.id,
      ...(value.model === undefined ? {} : { model: value.model }),
      binding: resolveBinding(registry, value),
      tools: value.runtimeOptions.opencode.tools,
    };
  } catch (error) {
    warn(`agent ${value.id} is left out of the OpenCode configuration: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

export function configureOpenCode(
  runtime: Pick<OpenCodeRuntime, "configure">,
  registries: Registries[],
  warn: (message: string) => void,
): void {
  const profiles: Profile[] = [];
  for (const registry of registries) {
    const agents = [...registry.agents.values()].filter((entry) => entry.enabled && entry.value.runtime === "opencode");
    for (const { value } of agents) {
      const profile = profileOf(registry, value, warn);
      if (profile !== undefined) profiles.push(profile);
    }
  }
  runtime.configure(profiles);
}
