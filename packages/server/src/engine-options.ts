import type { EnginePorts, RuntimeRegistry } from "@arise/core";
import type { Channel } from "@arise/sdk/plugin";
import type { ModuleHost } from "./module-host.js";

export interface EngineOptions {
  dbPath: string;
  ports: EnginePorts;
  channels?: Channel[];
  stopFile: string;
  home?: string;
  modules?: ModuleHost;
  namer?: (prompt: string) => Promise<string | null>;
  tickMs?: number;
  random?: () => number;
  runtimeRegistry: RuntimeRegistry;
}
