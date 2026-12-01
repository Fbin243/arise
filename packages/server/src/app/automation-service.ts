import { CronService, WatchService } from "@arise/core";
import type { BusEvent } from "@arise/sdk/plugin";
import { backgroundSpecs } from "./watch-defs.js";
import { type ChannelConsume, rebuildChannels } from "./channels.js";
import type { ConfigRuntime } from "./config-runtime.js";
import { findCron } from "./cron-jobs.js";
import { type JobEngine, armScheduled, bindEngineJobs, pumpEngine } from "./jobs.js";
import type { Kernel } from "./kernel.js";
import type { QuestService } from "./quest-service.js";
import { cronOptions, watchOptions } from "./schedule-options.js";
import { runTriggerThen } from "./trigger-run.js";
import { HookState } from "./webhook-state.js";

const PUMP_MS = 2000;
const DRAIN_ROUNDS = 3;

export interface DeliveryResult {
  at: number;
  ok: boolean;
  detail: string;
}

export class AutomationService {
  readonly hooks = new HookState();
  readonly notifierResults = new Map<string, DeliveryResult>();
  readonly channelReceive = new Map<string, DeliveryResult>();
  private bound: QuestService | undefined;
  private cronService: CronService | undefined;
  private watchService: WatchService | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private closing = false;
  private paused = false;
  private moduleDrain: Promise<boolean> = Promise.resolve(true);
  private readonly ticks = new Set<Promise<void>>();
  private readonly producers = new Set<Promise<unknown>>();
  private readonly consumers = new Set<Promise<void>>();
  private readonly consume: ChannelConsume = { abort: new AbortController(), ids: new Set(), pending: this.consumers };

  constructor(
    private readonly k: Kernel,
    private readonly config: ConfigRuntime,
  ) {}

  get blocked(): boolean {
    return this.paused || this.closing;
  }

  track<T>(work: Promise<T>): Promise<T> {
    this.producers.add(work);
    void work.then(
      () => this.producers.delete(work),
      () => this.producers.delete(work),
    );
    return work;
  }

  wire(app: QuestService): void {
    this.cronService = new CronService(this.k.store, cronOptions(app));
    this.watchService = new WatchService(this.k.store, watchOptions(app));
    bindEngineJobs(this.context(app));
  }

  get cron(): CronService {
    if (this.cronService === undefined) throw new Error("automation is not wired");
    return this.cronService;
  }

  get watches(): WatchService {
    if (this.watchService === undefined) throw new Error("automation is not wired");
    return this.watchService;
  }

  pump(): void {
    if (this.closing || this.paused) return;
    const run = pumpEngine(this.context()).then(
      () => undefined,
      (e: unknown) => {
        this.k.telemetry.log.error({ err: e instanceof Error ? e.message : String(e) }, "job pump failed");
      },
    );
    this.ticks.add(run);
    void run.finally(() => this.ticks.delete(run));
  }

  arm(at?: number): void {
    if (this.closing || this.paused) return;
    armScheduled(this.context(), at);
  }

  startTimers(): void {
    this.stopTimers();
    if (this.closing || this.paused) return;
    this.arm();
    this.timer = setInterval(() => this.pump(), PUMP_MS);
  }

  stopTimers(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  pause(): void {
    if (this.paused || this.closing) return;
    this.paused = true;
    this.hooks.pause();
    this.stopTimers();
    this.watches.stopTimer();
    this.consume.abort.abort();
    this.k.worker.pause();
    for (const rt of this.config.runtimes()) rt.dispatcher.suspendStarts();
    this.moduleDrain = (this.k.options.modules?.pause() ?? Promise.resolve()).then(
      () => true,
      (error: unknown) => {
        this.k.telemetry.log.error({ err: error instanceof Error ? error.message : String(error) }, "integration drain failed");
        return false;
      },
    );
  }

  resume(app: QuestService): void {
    if (this.closing) throw new Error("automation is closing");
    if (this.k.options.modules !== undefined) throw new Error("integration resume requires releaseAsync");
    this.resumeProducers(app);
  }

  async resumeAsync(app: QuestService): Promise<void> {
    if (this.closing) throw new Error("automation is closing");
    if (!this.paused) return;
    await this.moduleDrain;
    await this.k.options.modules?.resume(this.config.moduleSets());
    this.resumeProducers(app);
  }

  private resumeProducers(app: QuestService): void {
    if (this.closing || !this.paused) return;
    this.paused = false;
    try {
      this.reconcile(app);
      this.startTimers();
      this.k.worker.resume();
      for (const rt of this.config.runtimes()) rt.dispatcher.resumeStarts();
      this.hooks.resume();
    } catch (error) {
      this.pause();
      throw error;
    }
  }

  activity(): { running: number; queued: number; jobs: number } {
    const counts = this.config.runtimes().map((rt) => rt.dispatcher.activity());
    return {
      running: counts.reduce((sum, c) => sum + c.running, 0),
      queued: counts.reduce((sum, c) => sum + c.queued, 0),
      jobs: this.k.worker.inflight + this.ticks.size + this.producers.size + this.consumers.size,
    };
  }

  async quiet(graceMs: number): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), graceMs);
    });
    const settle = async (): Promise<boolean> => {
      if (!(await this.moduleDrain)) return false;
      for (let round = 0; round < DRAIN_ROUNDS; round++) {
        await Promise.all([...this.ticks, ...this.consumers]);
        await Promise.allSettled([...this.producers]);
        await Promise.all([this.hooks.idle(), this.k.worker.idle(), this.cron.idle(), this.watches.idle()]);
        await Promise.all(this.config.runtimes().map((rt) => rt.dispatcher.quiet()));
      }
      return true;
    };
    try {
      return await Promise.race([settle(), expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  reconcile(app: QuestService): void {
    if (this.closing || this.paused) {
      for (const rt of this.config.runtimes()) rt.dispatcher.suspendStarts();
      return;
    }
    this.watches.reconcile(backgroundSpecs(app), !this.config.hasCronProblems());
    this.cron.armAll();
    rebuildChannels(app, this.consume);
  }

  async reconcileIntegrations(app: QuestService): Promise<void> {
    if (this.closing || this.paused) {
      for (const rt of this.config.runtimes()) rt.dispatcher.suspendStarts();
      return;
    }
    await this.k.options.modules?.reconcile(this.config.moduleSets());
    if (this.closing || this.paused) return;
    rebuildChannels(app, this.consume);
  }

  async quiesce(graceMs: number): Promise<boolean> {
    this.pause();
    this.closing = true;
    this.consume.abort.abort();
    this.stopTimers();
    this.watches.stopTimer();
    this.hooks.close();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), graceMs);
    });
    try {
      return await Promise.race([this.drain().then(() => true as const), expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async drain(): Promise<void> {
    if (!(await this.moduleDrain)) throw new Error("integration drain was not acknowledged");
    for (let round = 0; round < DRAIN_ROUNDS; round++) {
      await Promise.all([...this.ticks, ...this.consumers]);
      await Promise.allSettled([...this.producers]);
      await Promise.all([this.hooks.drain(), this.k.worker.idle(), this.cron.idle(), this.watches.idle()]);
      await Promise.all(this.config.runtimes().map((rt) => rt.dispatcher.quiet()));
    }
  }

  close(): void {
    this.closing = true;
    this.consume.abort.abort();
    this.stopTimers();
    this.watches.stopTimer();
    this.hooks.close();
  }

  private context(app?: QuestService): JobEngine {
    if (app !== undefined) this.bound = app;
    const bound = this.bound;
    if (bound === undefined) throw new Error("automation is not wired");
    return {
      store: this.k.store,
      bus: this.k.bus,
      worker: this.k.worker,
      outbox: this.k.outbox,
      life: this.k.life,
      cron: this.cron,
      watches: this.watches,
      runtimes: () => this.config.runtimes(),
      runtimeFor: (q: Parameters<ConfigRuntime["runtimeFor"]>[0]) => this.config.runtimeFor(q),
      links: {
        stop: (questId: string, reason: string) => bound.commands.stop(questId, reason),
        runTrigger: async (id: string, event: BusEvent, count: number) => {
          await runTriggerThen(bound, id, event, count);
        },
        findCron: (key: string) => findCron(this.config, key),
        runtimeOf: (questId: string) => this.config.runtimeOf(questId),
        flowHost: () => ({
          store: this.k.store,
          runtimeFor: (quest) => this.config.runtimeFor(quest),
          stop: (questId, reason) => bound.commands.stop(questId, reason),
        }),
      },
    };
  }
}
