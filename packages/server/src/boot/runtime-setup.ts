import { createAcpRuntime, createLlmRuntime, resolveAcpEnv, resolveLlmModel, type LlmProviderConfig } from "@arise/adapters";
import type { AgentRuntime } from "@arise/sdk/ports";
import { RuntimeRegistry, type Registries } from "@arise/core";

interface LlmSetup {
  providers: () => Record<string, LlmProviderConfig>;
  env: (name: string) => string | undefined;
}

export function createRuntimeRegistry(
  opencode: AgentRuntime,
  llm: LlmSetup = { providers: () => ({}), env: () => undefined },
): RuntimeRegistry {
  return new RuntimeRegistry().register(opencode).register(
    createLlmRuntime({
      resolveModel: (ref) => resolveLlmModel(ref, llm.providers(), llm.env),
    }),
  );
}

export function registerDeclaredRuntimes(
  registry: RuntimeRegistry,
  registries: Registries,
  env: (name: string) => string | undefined,
  inherited?: () => Record<string, string | undefined>,
): void {
  for (const entry of registries.runtimes.values()) {
    if (!entry.enabled || registry.has(entry.id)) continue;
    registry.register(
      createAcpRuntime({
        id: entry.id,
        command: entry.value.command,
        args: [...entry.value.args],
        env: resolveAcpEnv(entry.value.env, env),
        ...(inherited === undefined ? {} : { inherited }),
        capabilities: entry.value.capabilities,
      }),
    );
  }
}
