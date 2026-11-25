import { createAcpRuntime, createLlmRuntime, providerOf, resolveAcpEnv, resolveLlmModel, type LlmProviderConfig } from "@arise/adapters";
import type { AgentRuntime } from "@arise/sdk/ports";
import { RuntimeRegistry, type Registries } from "@arise/core";
import { dirname, isAbsolute, join } from "node:path";
import { aliasesOf, originOf } from "../packs/registry.js";

interface LlmSetup {
  providers: () => Record<string, LlmProviderConfig>;
  env: (name: string) => string | undefined;
  warn?: (message: string) => void;
}

export function createRuntimeRegistry(
  opencode: AgentRuntime,
  llm: LlmSetup = { providers: () => ({}), env: () => undefined },
): RuntimeRegistry {
  return new RuntimeRegistry().register(opencode).register(
    createLlmRuntime({
      resolveModel: (ref) => resolveLlmModel(ref, llm.providers(), llm.env),
      pricing: (ref) => llm.providers()[providerOf(ref)]?.pricing,
      ...(llm.warn === undefined ? {} : { warn: llm.warn }),
    }),
  );
}

function commandOf(path: string, command: string, inPack: boolean): string {
  if (!inPack || isAbsolute(command) || !command.includes("/")) return command;
  return join(dirname(dirname(path)), command);
}

export function registerDeclaredRuntimes(
  registry: RuntimeRegistry,
  registries: Registries,
  env: (name: string) => string | undefined,
  inherited?: () => Record<string, string | undefined>,
): void {
  const aliases = [...aliasesOf(registries.runtimes)];
  for (const entry of registries.runtimes.values()) {
    if (!entry.enabled) continue;
    const command = commandOf(entry.path, entry.value.command, originOf(entry) !== undefined);
    const ids = [entry.id, ...aliases.filter(([, full]) => full === entry.id).map(([short]) => short)];
    for (const id of ids) {
      if (registry.has(id)) continue;
      registry.register(
        createAcpRuntime({
          id,
          command,
          args: [...entry.value.args],
          env: resolveAcpEnv(entry.value.env, env),
          ...(inherited === undefined ? {} : { inherited }),
          capabilities: entry.value.capabilities,
        }),
      );
    }
  }
}
