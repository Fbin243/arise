import type { ActionRegistry } from "../actions/registry.js";
import type { EventBus } from "../bus.js";
import type { AriseConfig } from "../config.js";
import type { Lifecycle } from "../lifecycle.js";
import type { Registries } from "../registry/load.js";
import type { EnginePorts } from "../repo-port.js";
import type { Store } from "../store/index.js";
import type { RuntimeRegistry } from "../runtime/registry.js";
import type { Telemetry } from "../telemetry/telemetry.js";
import type { ChannelRegistry } from "./channels.js";
import type { ChildStart, WatchBind } from "./deps.js";

export interface QuestExecutorDeps {
  store: Store;
  life: Lifecycle;
  ports: EnginePorts;
  config: AriseConfig;
  stopFileExists: () => boolean;
  registries?: Registries;
  actions?: ActionRegistry;
  bus?: EventBus;
  watches?: WatchBind;
  env?: (name: string) => string | undefined;
  home?: string | null;
  guardrailFile?: (questId: string, id: string) => string | undefined;
  random?: () => number;
  watchdogTickMs?: number;
  useRepo?: (path: string) => Promise<string>;
  startPipeline?: (request: ChildStart) => Promise<string>;
  triggerCron?: (id: string) => void;
  channelSet?: ChannelRegistry;
  runtimeRegistry: RuntimeRegistry;
  telemetry?: Telemetry;
}
