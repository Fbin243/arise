import type {
  ChannelRegistry,
  EnginePorts,
  EventBus,
  JobWorker,
  Lifecycle,
  Outbox,
  RuntimeRegistry,
  RuntimeScope,
  Store,
  Telemetry,
  TriggerEngine,
} from "@arise/core";
import type { AppEnv } from "./env.js";
import { AutomationService } from "./automation-service.js";
import { ConfigRuntime, type ReloadResult, type RepoRuntime } from "./config-runtime.js";
import { API_VERSION } from "@arise/sdk/plugin";
import { deliver } from "../infra/deliver.js";
import { PackManager } from "../packs/manager.js";
import { packScriptPort, scriptQuestId } from "../packs/script-env.js";
import { type DoctorContext, defaultDoctorContext } from "./doctor.js";
import { runtimeFactory } from "./executors.js";
import { type Kernel, createKernel, runtimeScopeOf } from "./kernel.js";
import type { ServiceOptions } from "./options.js";
import { QuestCommands } from "./quest-commands.js";
import { QuestQueries } from "./quest-queries.js";
import { RequestService } from "./requests.js";
import { MaintenanceGate } from "./maintenance.js";
import { RecoveryService } from "./recovery-service.js";
import { doctorRuntime } from "./doctor-runtime.js";
import { startQuestDoctor } from "./quest-doctor.js";
import { bindStepChat } from "./step-chat.js";
import { ChatService } from "./chat-service.js";

export type { RepoRuntime } from "./config-runtime.js";
export type { ServiceOptions } from "./options.js";

import { statesOf } from "../packs/integration-check.js";
export const SHUTDOWN_GRACE_MS = 10_000;

export class QuestService {
  readonly config: ConfigRuntime;
  readonly automation: AutomationService;
  readonly commands: QuestCommands;
  readonly requests: RequestService;
  readonly queries: QuestQueries;
  readonly recovery: RecoveryService;
  readonly packs: PackManager;
  readonly maintenance: MaintenanceGate;
  readonly chats: ChatService = new ChatService(this);
  private readonly kernel: Kernel;
  private readonly repoListeners = new Set<(path: string) => void | Promise<void>>();
  private closed = false;

  constructor(given: ServiceOptions, doctor: DoctorContext = defaultDoctorContext(given.stopFile)) {
    const options: ServiceOptions = {
      ...given,
      ports: {
        ...given.ports,
        script: packScriptPort(given.ports.script, (args) => {
          const questId = scriptQuestId(args.input);
          if (questId !== undefined && this.kernel.store.quests.get(questId) !== undefined) return this.config.runtimeOf(questId).packs;
          return this.config.repoByPath(args.cwd)?.packs ?? this.config.allPacks();
        }),
      },
    };
    const fetcher = options.packs?.fetch ?? ((url: string) => fetch(url));
    this.packs = new PackManager({
      source: {
        githubBase: options.packs?.githubBase ?? "https://github.com",
        git: options.packs?.git ?? "git",
        fetch: fetcher,
        home: options.home ?? undefined,
      },
      inspect: { apiVersion: API_VERSION, which: (bin) => Bun.which(bin), integrations: () => statesOf(this.config.baseSet.list) },
      cwd: options.home ?? process.cwd(),
    });
    this.config = new ConfigRuntime(options);
    this.kernel = createKernel(options);
    this.config.attach(this.kernel);
    this.automation = new AutomationService(this.kernel, this.config);
    this.commands = new QuestCommands(this.kernel, this.config, this.automation);
    this.requests = new RequestService(
      this.kernel,
      this.config,
      (targets, text) => deliver(this, targets, { area: "hooks", source: "requests", title: "request rejected", text }),
      this.automation,
    );
    this.queries = new QuestQueries(this.kernel, this.config);
    this.recovery = new RecoveryService(this.kernel, this.config, this.automation, doctor);
    this.recovery.diagnose = (id) => startQuestDoctor(this, id);
    this.automation.wire(this);
    this.maintenance = new MaintenanceGate({
      pause: () => this.automation.pause(),
      resume: () => this.automation.resume(this),
      resumeAsync: () => this.automation.resumeAsync(this),
      activity: () => this.automation.activity(),
      quiet: (graceMs) => this.automation.quiet(graceMs),
    });
    this.config.boot({
      factory: runtimeFactory({
        kernel: this.kernel,
        config: this.config,
        automation: this.automation,
        commands: this.commands,
        requests: this.requests,
      }),
      repoAdded: async (path) => {
        await this.automation.reconcileIntegrations(this);
        for (const fn of [...this.repoListeners]) await fn(path);
      },
    });
    for (const runtime of this.kernel.runtimes.list()) this.kernel.runtimes.register(doctorRuntime(this, runtime));
    bindStepChat(this);
  }

  get packOptions(): NonNullable<ServiceOptions["packs"]> {
    return this.kernel.options.packs ?? {};
  }

  get packFetch(): (url: string) => Promise<Response> {
    return this.packOptions.fetch ?? ((url) => fetch(url));
  }

  get store(): Store {
    return this.kernel.store;
  }

  get life(): Lifecycle {
    return this.kernel.life;
  }

  get bus(): EventBus {
    return this.kernel.bus;
  }

  get channels(): ChannelRegistry {
    return this.kernel.channels;
  }

  get worker(): JobWorker {
    return this.kernel.worker;
  }

  get outbox(): Outbox {
    return this.kernel.outbox;
  }

  get triggers(): TriggerEngine {
    return this.kernel.triggers;
  }

  get telemetry(): Telemetry {
    return this.kernel.telemetry;
  }

  get ports(): EnginePorts {
    return this.kernel.options.ports;
  }

  get doctorTranscript() {
    return this.kernel.options.doctorTranscript;
  }

  get home(): string | null {
    return this.kernel.options.home ?? null;
  }

  get stopFile(): string {
    return this.kernel.options.stopFile;
  }

  get modules(): ServiceOptions["modules"] {
    return this.kernel.options.modules;
  }

  get extraChannels(): NonNullable<ServiceOptions["channels"]> {
    return this.kernel.options.channels ?? [];
  }

  get runtimeScope(): RuntimeScope {
    return runtimeScopeOf(this.kernel);
  }

  agentRuntimes(): RuntimeRegistry {
    return this.kernel.runtimes;
  }

  get secrets(): AppEnv {
    return this.kernel.options.env;
  }

  env(name: string): string | undefined {
    return this.kernel.options.env.get(name);
  }

  reloadAll(): string[];
  reloadAll(options: { atomic: true }): ReloadResult;
  reloadAll(options?: { atomic: true }): string[] | ReloadResult {
    if (options?.atomic) {
      if (this.maintenance.active) return { applied: false, problems: ["automatic reload is blocked during maintenance"] };
      const result = this.config.reloadAll(options);
      if (result.applied) this.reconcileReload(result);
      return result;
    }
    const problems = this.config.reloadAll();
    this.automation.reconcile(this);
    return problems;
  }

  private reconcileReload(result: ReloadResult): void {
    try {
      this.automation.reconcile(this);
    } catch (error) {
      result.problems.push(`reconciling automation: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async recover(): Promise<void> {
    if (this.maintenance.active) throw new Error("recovery is blocked during maintenance");
    await this.recovery.recover();
  }

  reconcileIntegrations(): Promise<void> {
    return this.automation.reconcileIntegrations(this);
  }

  adoptRepo(path: string): Promise<string> {
    return this.config.adoptRepo(path);
  }

  async connectRepo(path: string): Promise<RepoRuntime> {
    const rt = this.config.registerRepo(path);
    await this.automation.reconcileIntegrations(this);
    for (const fn of [...this.repoListeners]) await fn(path);
    return rt;
  }

  onRepoAdded(listener: (path: string) => void | Promise<void>): () => void {
    this.repoListeners.add(listener);
    return () => this.repoListeners.delete(listener);
  }

  addRepo(path: string): RepoRuntime {
    const rt = this.config.registerRepo(path);
    if (this.maintenance.active) rt.dispatcher.suspendStarts();
    return rt;
  }

  quiesce(graceMs: number = SHUTDOWN_GRACE_MS): Promise<boolean> {
    return this.automation.quiesce(graceMs);
  }

  async shutdown(graceMs: number = SHUTDOWN_GRACE_MS): Promise<boolean> {
    const drained = await this.quiesce(graceMs);
    if (drained) this.close();
    return drained;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.automation.close();
    this.kernel.store.close();
  }
}
