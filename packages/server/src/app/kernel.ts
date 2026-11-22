import {
  ChannelRegistry,
  EventBus,
  type JobWorker,
  Lifecycle,
  type Outbox,
  type RuntimeRegistry,
  type RuntimeScope,
  Telemetry,
  RunningLedger,
  Store,
  type TriggerEngine,
} from "@arise/core";
import { localChannel } from "./channels.js";
import { createJobs } from "./jobs.js";
import type { LlmProviders, ServiceOptions } from "./options.js";

export interface Kernel {
  readonly options: ServiceOptions;
  readonly store: Store;
  readonly life: Lifecycle;
  readonly bus: EventBus;
  readonly channels: ChannelRegistry;
  readonly ledger: RunningLedger;
  readonly worker: JobWorker;
  readonly outbox: Outbox;
  readonly triggers: TriggerEngine;
  readonly runtimes: RuntimeRegistry;
  readonly telemetry: Telemetry;
}

export function runtimeScopeOf(kernel: Kernel): RuntimeScope {
  return { store: kernel.store, registry: kernel.runtimes, fallback: kernel.options.ports.runtime };
}

export function createKernel(options: ServiceOptions, providers: LlmProviders): Kernel {
  const store = new Store(options.dbPath, { outputKeys: options.modules?.outputKeys() ?? [] });
  const bus = new EventBus(store);
  const channels = new ChannelRegistry();
  channels.register(localChannel(options.home ?? null));
  for (const channel of options.channels ?? []) channels.register(channel, true);
  const telemetry = options.telemetry ?? Telemetry.silent();
  const jobs = createJobs(store, bus, telemetry);
  return {
    options,
    store,
    life: new Lifecycle(store),
    bus,
    channels,
    ledger: new RunningLedger(),
    worker: jobs.worker,
    outbox: jobs.outbox,
    triggers: jobs.triggers,
    runtimes: options.runtimes(providers),
    telemetry,
  };
}
