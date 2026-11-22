import type { LlmProviderConfig } from "@arise/adapters";
import type { EnginePorts, RuntimeRegistry, Telemetry } from "@arise/core";
import type { Channel } from "@arise/sdk/plugin";
import type { AppEnv } from "./env.js";
import type { ModuleHost } from "./module-host.js";

export type LlmProviders = () => Record<string, LlmProviderConfig>;

export interface ServiceOptions {
  dbPath: string;
  ports: EnginePorts;
  channels?: Channel[];
  stopFile: string;
  home?: string;
  workspace?: string;
  env: AppEnv;
  modules?: ModuleHost;
  namer?: (prompt: string) => Promise<string | null>;
  tickMs?: number;
  random?: () => number;
  runtimes: (providers: LlmProviders) => RuntimeRegistry;
  telemetry?: Telemetry;
}
