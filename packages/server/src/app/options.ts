import type { LlmProviderConfig } from "@arise/adapters";
import type { EnginePorts, Registries, RuntimeRegistry, Telemetry } from "@arise/core";
import type { Channel } from "@arise/sdk/plugin";
import type { AppEnv } from "./env.js";
import type { ModuleHost } from "./module-host.js";

export interface PackOptions {
  githubBase?: string;
  githubApi?: string;
  git?: string;
  fetch?: (url: string) => Promise<Response>;
  indexes?: string[];
}

export type LlmProviders = () => Record<string, LlmProviderConfig>;

export interface ServiceOptions {
  dbPath: string;
  onDatabaseBackup?: (path: string) => void;
  ports: EnginePorts;
  channels?: Channel[];
  stopFile: string;
  home?: string;
  defaultsDir?: string;
  workspace?: string;
  env: AppEnv;
  modules?: ModuleHost;
  namer?: (prompt: string) => Promise<string | null>;
  tickMs?: number;
  random?: () => number;
  runtimes: (providers: LlmProviders) => RuntimeRegistry;
  telemetry?: Telemetry;
  packs?: PackOptions;
  onRegistriesReload?: (registries: Registries[]) => void;
}
