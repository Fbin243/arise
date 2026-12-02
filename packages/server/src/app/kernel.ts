import {
  ChannelRegistry,
  EventBus,
  type JobWorker,
  Lifecycle,
  OutputFiles,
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
import type { ServiceOptions } from "./options.js";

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
  return { store: kernel.store, registry: kernel.runtimes };
}

export function createKernel(options: ServiceOptions): Kernel {
  const store = new Store(options.dbPath, { outputKeys: options.modules?.outputKeys() ?? [], onBackup: options.onDatabaseBackup });
  const bus = new EventBus(store);
  const channels = new ChannelRegistry();
  channels.register(localChannel(options.home ?? null));
  for (const channel of options.channels ?? []) channels.register(channel, true);
  const telemetry = options.telemetry ?? Telemetry.silent();
  const jobs = createJobs(store, bus, telemetry);
  return {
    options,
    store,
    life: new Lifecycle(store, new OutputFiles(options.home ?? null)),
    bus,
    channels,
    ledger: new RunningLedger(),
    worker: jobs.worker,
    outbox: jobs.outbox,
    triggers: jobs.triggers,
    runtimes: options.runtimes(),
    telemetry,
  };
}
