import type { ActionRegistry } from "../actions/registry.js";
import type { EventBus } from "../bus.js";
import type { AriseConfig } from "../config.js";
import type { Lifecycle } from "../lifecycle.js";
import type { EnginePorts } from "../repo-port.js";
import type { Registries } from "../registry/load.js";
import type { Store } from "../store/index.js";
import type { RuntimeRegistry } from "../runtime/registry.js";
import type { ChannelRegistry } from "./channels.js";
import type { Telemetry } from "../telemetry/telemetry.js";
import type { StepRuns } from "./step-runs.js";
import type { PipelineStart } from "@arise/sdk/plugin";

export type ChildStart = PipelineStart & { link?: string };

export interface WatchSpec {
  questId: string;
  stepId: string;
  every: string;
  watcher?: string;
  with: Record<string, unknown>;
}

export interface WatchBind {
  ensure(spec: WatchSpec): void;
  drop(questId: string, stepId: string): void;
}

export interface EngineDeps extends Registries {
  store: Store;
  life: Lifecycle;
  ports: EnginePorts;
  config: AriseConfig;
  actions: ActionRegistry;
  bus: EventBus;
  watches: WatchBind;
  runs: StepRuns;
  env: (name: string) => string | undefined;
  home: string | null;
  guardrailFile?: (questId: string, id: string) => string | undefined;
  random: () => number;
  stopFileExists: () => boolean;
  channelSet: ChannelRegistry;
  runtimeRegistry: RuntimeRegistry;
  telemetry: Telemetry;
  useRepo?: (path: string) => Promise<string>;
  startPipeline?: (request: ChildStart) => Promise<string>;
  triggerCron?: (id: string) => void;
}
