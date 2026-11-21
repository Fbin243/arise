import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import {
  ConfigSchema,
  moduleSettings,
  CronService,
  type Dispatcher,
  EventBus,
  ModuleSet,
  ActionRegistry,
  ChannelRegistry,
  Lifecycle,
  type QuestExecutor,
  Store,
  legacySignal,
  WatchService,
  type StepFacts,
  loadRegistriesUnchecked,
  applyAgentOverrides,
  DEFAULTS_DIR,
  validateRegistries,
  standardLayers,
  stepFactsOf,
  type AriseConfig,
  type QuestRow,
  type Registries,
  type EnginePorts,
  type RuntimeRegistry,
  RunningLedger,
  needsRepo,
  type Entry,
  type JobWorker,
  type Outbox,
  type TriggerEngine,
} from "@arise/core";
import type { EngineOptions } from "./engine-options.js";
export type { EngineOptions } from "./engine-options.js";
import type { WorktreeListItem, WorktreeSwitchPlan } from "@arise/builtins";
import type { Signal } from "@arise/sdk/plugin";
import { ignoreFailure } from "@arise/sdk/ports";
import { loadConfigFile, loadRepoConfig, userConfigPath } from "./config-files.js";
import { cronOptions, watchOptions } from "./engine-schedule.js";
import { backgroundSpecs } from "./watch-defs.js";
import { questDetail, questView } from "./quest-view.js";
import { questSteps } from "./quest-steps.js";
import type { ModuleHost } from "./module-host.js";
import { type ChannelConsume, localChannel, rebuildChannels } from "./engine-channels.js";
import { baseRuntime, repoRuntime } from "./engine-exec.js";
import { defaultRepo } from "./workspace-repo.js";
import { listWorktrees, switchWorktree } from "./engine-worktrees.js";
import { type QuestOptions, startQuest } from "./engine-quest.js";
import { HookState } from "./webhook-state.js";
import { armScheduled, bindEngineJobs, createJobs, reloadTriggers, startJobLoop, stopJobLoop } from "./engine-jobs.js";

function overlay<T>(into: Map<string, Entry<T>>, from: Map<string, Entry<T>>, prefix: string): void {
  for (const [id, e] of from) if (e.source === "project") into.set(`${prefix}:${id}`, e);
}

export interface QuestRuntime {
  path: string | null;
  config: AriseConfig;
  pipeline: QuestExecutor;
  dispatcher: Dispatcher;
  set: ModuleSet;
  problems: string[];
}

export interface RepoRuntime extends QuestRuntime {
  id: string;
  path: string;
  name: string;
}

export class Engine {
  readonly store: Store;
  readonly life: Lifecycle;
  readonly bus: EventBus;
  readonly cron: CronService;
  readonly watches: WatchService;
  readonly repos = new Map<string, RepoRuntime>();
  readonly hooks = new HookState();
  readonly notifierResults = new Map<string, { at: number; ok: boolean; detail: string }>();
  baseConfig: AriseConfig;
  baseSet: ModuleSet;
  baseRegistries: Registries;
  baseActions: ActionRegistry;
  baseProblems: string[] = [];
  configNotes: string[] = [];
  readonly ledger = new RunningLedger();
  readonly worker: JobWorker;
  readonly outbox: Outbox;
  readonly triggers: TriggerEngine;
  private baseRt: QuestRuntime | undefined;
  readonly channels: ChannelRegistry;
  readonly channelReceive = new Map<string, { at: number; ok: boolean; detail: string }>();
  repoAddedHook: (path: string) => Promise<void> = () => Promise.resolve();
  private channelConsume: ChannelConsume = { abort: new AbortController(), ids: new Set() };

  constructor(readonly o: EngineOptions) {
    this.store = new Store(o.dbPath, { outputKeys: o.modules?.outputKeys() ?? [] });
    this.life = new Lifecycle(this.store);
    this.bus = new EventBus(this.store);
    this.channels = new ChannelRegistry();
    this.channels.register(localChannel(this));
    for (const channel of o.channels ?? []) this.channels.register(channel, true);
    this.baseConfig = this.loadBaseConfig();
    this.baseSet = this.setFor(this.baseConfig);
    this.baseActions = new ActionRegistry(this.baseSet, standardLayers(o.home ?? null, null, DEFAULTS_DIR, this.baseSet.layers()));
    this.baseRegistries = loadRegistriesUnchecked(standardLayers(o.home ?? null, null, DEFAULTS_DIR, this.baseSet.layers())).registries;
    this.bus.validate = (name, payload) => this.validateEvent(name, payload);
    const jobs = createJobs(this.store, this.bus);
    this.worker = jobs.worker;
    this.outbox = jobs.outbox;
    this.triggers = jobs.triggers;
    bindEngineJobs(this);
    this.cron = new CronService(this.store, cronOptions(this));
    this.watches = new WatchService(this.store, watchOptions(this));
    this.reloadBase();
    this.baseRt = baseRuntime(this);
  }

  private loadBaseConfig(): AriseConfig {
    const loaded =
      this.o.home === undefined ? { config: ConfigSchema.parse({}), notes: [] as string[] } : loadConfigFile(userConfigPath(this.o.home));
    this.configNotes = loaded.notes;
    return loaded.config;
  }

  get base(): QuestRuntime {
    if (this.baseRt === undefined) throw new Error("engine is not ready");
    return this.baseRt;
  }

  runtimes(): QuestRuntime[] {
    return [this.base, ...this.repos.values()];
  }

  repoAdded(path: string): Promise<void> {
    return this.repoAddedHook(path);
  }

  get ports(): EnginePorts {
    return this.o.ports;
  }

  env(name: string): string | undefined {
    return process.env[name];
  }

  get home(): string | null {
    return this.o.home ?? null;
  }

  get modules(): ModuleHost | undefined {
    return this.o.modules;
  }

  get namer(): EngineOptions["namer"] {
    return this.o.namer;
  }

  get stopFile(): string {
    return this.o.stopFile;
  }

  get tickMs(): number | undefined {
    return this.o.tickMs;
  }

  get random(): (() => number) | undefined {
    return this.o.random;
  }

  agentRuntimes(): RuntimeRegistry {
    return this.o.runtimeRegistry;
  }

  private setFor(config: AriseConfig): ModuleSet {
    const host = this.o.modules;
    return host === undefined ? new ModuleSet([]) : host.setFor(moduleSettings(config));
  }

  reloadBase(): void {
    this.baseConfig = this.loadBaseConfig();
    this.baseSet = this.setFor(this.baseConfig);
    this.baseActions = new ActionRegistry(this.baseSet, standardLayers(this.o.home ?? null, null, DEFAULTS_DIR, this.baseSet.layers()));
    const { registries, problems } = loadRegistriesUnchecked(
      standardLayers(this.o.home ?? null, null, DEFAULTS_DIR, this.baseSet.layers()),
    );
    this.baseRegistries = { ...registries, agents: applyAgentOverrides(registries.agents, this.baseConfig.agents) };
    this.baseProblems = [...problems, ...validateRegistries(this.baseRegistries, this.baseActions.sets())];
    reloadTriggers(this.store, this.baseRegistries);
    if (this.baseRt !== undefined) {
      this.baseRt.config = this.baseConfig;
      this.baseRt.set = this.baseSet;
      this.baseRt.problems = this.baseProblems;
      this.baseRt.pipeline.reload(this.baseConfig, this.baseRegistries, this.baseActions);
    }
  }

  private validateEvent(name: string, payload: Record<string, unknown>): string | null {
    if (/^(?:quest|custom|arise|hook|cron|watch)\./.test(name)) return null;
    const sets = [this.baseSet, ...[...this.repos.values()].map((r) => r.set)];
    for (const set of sets) {
      const entry = set.event(name);
      if (entry === undefined) continue;
      const r = entry.schema.safeParse(payload);
      return r.success ? null : r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    }
    return `undeclared event (declare it in an integration or use the custom. prefix)`;
  }

  loadFor(path: string): { config: AriseConfig; registries: Registries; set: ModuleSet; problems: string[] } {
    const { config, notes } = loadRepoConfig(path, this.o.home);
    this.configNotes = [...new Set([...this.configNotes, ...notes])];
    const set = this.setFor(config);
    const kinds = new ActionRegistry(set, standardLayers(this.o.home ?? null, path, DEFAULTS_DIR, set.layers()));
    const loaded = loadRegistriesUnchecked(standardLayers(this.o.home ?? null, path, DEFAULTS_DIR, set.layers()));
    const registries = { ...loaded.registries, agents: applyAgentOverrides(loaded.registries.agents, config.agents) };
    return { config, registries, set, problems: [...loaded.problems, ...validateRegistries(registries, kinds.sets())] };
  }

  reloadRepo(rt: RepoRuntime): void {
    const { config, registries, set, problems } = this.loadFor(rt.path);
    rt.config = config;
    rt.set = set;
    rt.problems = problems;
    rt.pipeline.reload(
      config,
      registries,
      new ActionRegistry(set, standardLayers(this.o.home ?? null, rt.path, DEFAULTS_DIR, set.layers())),
    );
  }

  reloadAll(): string[] {
    this.reloadBase();
    const problems: string[] = this.baseProblems.map((p) => `base: ${p}`);
    for (const rt of this.repos.values()) {
      try {
        this.reloadRepo(rt);
        problems.push(...rt.problems.map((p) => `${rt.name}: ${p}`));
      } catch (e) {
        problems.push(`${rt.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    reloadTriggers(this.store, this.allRegistries());
    const broken = [...this.baseProblems, ...[...this.repos.values()].flatMap((rt) => rt.problems)].some((p) => p.includes("cron "));
    this.watches.reconcile(backgroundSpecs(this), !broken);
    this.cron.armAll();
    rebuildChannels(this, this.channelConsume);
    return problems;
  }

  private allRegistries(): Parameters<typeof reloadTriggers>[1] {
    const all = {
      webhooks: new Map(this.baseRegistries.webhooks),
      cron: new Map(this.baseRegistries.cron),
      watchers: new Map(this.baseRegistries.watchers),
      triggers: new Map(this.baseRegistries.triggers),
    };
    for (const rt of this.repos.values()) {
      const own = rt.pipeline.registries;
      overlay(all.webhooks, own.webhooks, rt.id);
      overlay(all.cron, own.cron, rt.id);
      overlay(all.watchers, own.watchers, rt.id);
      overlay(all.triggers, own.triggers, rt.id);
    }
    return all;
  }

  async reconcileIntegrations(): Promise<void> {
    await this.o.modules?.reconcile([this.baseSet, ...[...this.repos.values()].map((r) => r.set)]);
    rebuildChannels(this, this.channelConsume);
  }

  registerRepo(path: string): RepoRuntime {
    const rt = repoRuntime(this, path, this.loadFor(path));
    this.repos.set(rt.id, rt);
    return rt;
  }

  async adoptRepo(path: string): Promise<string> {
    const known = this.repoByPath(path);
    if (known !== undefined) return known.id;
    if (!isAbsolute(path) || !existsSync(join(path, ".git"))) throw new Error(`not a git repository: ${path}`);
    const rt = this.addRepo(path);
    await this.reconcileIntegrations();
    await this.repoAdded(path);
    return rt.id;
  }

  addRepo(path: string): RepoRuntime {
    return this.registerRepo(path);
  }

  loadRepos(): void {
    for (const r of this.store.repos.all()) {
      if (existsSync(r.path)) this.addRepo(r.path);
    }
  }

  async advanceWaiting(): Promise<void> {
    for (const id of this.store.steps.waitingQuestIds()) {
      const q = this.store.quests.get(id);
      const rt = this.runtimeFor(q);
      if (rt !== undefined) await rt.dispatcher.advance(id);
    }
  }

  runtimeOf(questId: string): QuestRuntime {
    const q = this.store.quests.get(questId);
    if (!q) throw new Error(`unknown quest ${questId}`);
    const rt = this.runtimeFor(q);
    if (!rt) throw new Error(`repo not loaded for quest ${questId}`);
    return rt;
  }

  runtimeFor(q: Pick<QuestRow, "repo_id"> | undefined): QuestRuntime | undefined {
    if (q === undefined) return undefined;
    return q.repo_id === null ? this.base : this.repos.get(q.repo_id);
  }

  repoRuntimeOf(questId: string): RepoRuntime {
    const q = this.store.quests.must(questId);
    const rt = q.repo_id === null ? undefined : this.repos.get(q.repo_id);
    if (rt === undefined) throw new Error(`quest ${questId} has no repository`);
    return rt;
  }

  repoByRef(ref: string): RepoRuntime {
    const hit = [...this.repos.values()].find((r) => r.id === ref || r.name === ref || r.path === ref);
    if (!hit) throw new Error(`unknown repo ${ref}`);
    return hit;
  }

  repoByPath(path: string): RepoRuntime | undefined {
    return [...this.repos.values()].find((r) => r.path === path);
  }

  resolveRepo(repoRef: string | undefined, pipeline: string | undefined): RepoRuntime | undefined {
    if (repoRef !== undefined && repoRef !== "") return this.repoByRef(repoRef);
    const name = pipeline ?? this.base.config.pipeline;
    const def = name === undefined ? undefined : this.base.pipeline.registries.pipelines.get(name);
    return def?.enabled === true && needsRepo(this.base.pipeline.actions, def.value) ? defaultRepo(this) : undefined;
  }

  quest(repoRef: string | null, prompt: string, opts: QuestOptions = {}): Promise<string> {
    return startQuest(this, repoRef, prompt, opts);
  }

  async signal(questId: string, signal: Signal): Promise<void> {
    switch (signal.kind) {
      case "decide":
      case "message":
        await this.runtimeOf(questId).dispatcher.signal(questId, signal);
        return;
      case "resume":
        this.controls(questId).unpause(questId);
        return;
      case "stop":
        await this.stop(questId, signal.reason);
        return;
    }
  }

  approve(questId: string): Promise<void> {
    return this.signal(questId, legacySignal("approve"));
  }

  resume(questId: string, text: string): void {
    this.runtimeOf(questId).dispatcher.resume(questId, text);
  }

  answer(questId: string, text: string): Promise<void> {
    return this.signal(questId, legacySignal("answer", text));
  }

  feedback(questId: string, text: string): Promise<void> {
    return this.signal(questId, legacySignal("feedback", text));
  }

  async reply(questPrefix: string, text: string): Promise<void> {
    const q = this.store.quests.all().find((x) => x.id.startsWith(questPrefix));
    if (!q) throw new Error(`unknown quest ${questPrefix}`);
    if (q.needs_human) this.resume(q.id, text);
    else await this.steer(q.id, text);
  }

  accept(questId: string): Promise<void> {
    return this.signal(questId, legacySignal("accept"));
  }

  async reject(questId: string): Promise<void> {
    await this.signal(questId, legacySignal("reject"));
  }

  async stop(questId: string, reason = "stopped by human"): Promise<void> {
    const q = this.store.quests.get(questId);
    if (!q) throw new Error(`unknown quest ${questId}`);
    if (q.session_id)
      await ignoreFailure(this.o.ports.runtime.abort(q.session_id), (message) => {
        this.life.event(questId, "runtime.abort", message);
      });
    this.watches.stopQuest(questId, "quest stopped");
    this.store.subscriptions.dropQuest(questId);
    this.life.terminate(questId, reason);
    for (const rt of this.runtimes()) rt.pipeline.interrupt(questId, reason);
    if (!this.runtimeFor(q)?.pipeline.compensates(questId)) await this.base.pipeline.dispose(questId);
  }

  worktrees(questId: string): Promise<WorktreeListItem[]> {
    return listWorktrees(this, questId);
  }

  switchWorktree(questId: string, target: string, confirm: boolean): Promise<WorktreeSwitchPlan> {
    return switchWorktree(this, questId, target, confirm);
  }

  reArise(questId: string, opts: { fromStart?: boolean } = {}): void {
    this.runtimeOf(questId).dispatcher.reArise(questId, opts);
  }

  controls(questId: string) {
    return this.runtimeOf(questId).dispatcher.controls;
  }

  startTimers(): void {
    startJobLoop(this);
  }

  async steer(questId: string, text: string): Promise<void> {
    if (this.store.quests.must(questId).needs_human) {
      this.resume(questId, text);
      return;
    }
    const rt = this.runtimeOf(questId);
    const gate = await rt.pipeline.signal(questId, { kind: "message", text });
    if (gate.ok) {
      if (gate.rerun) rt.dispatcher.enqueue(questId);
      return;
    }
    this.bus.emit("quest.steer", { quest: questId, text }, { key: `steer:${questId}:${this.store.id()}`, source: "user" });
  }

  async recover(): Promise<void> {
    for (const rt of this.runtimes()) await rt.dispatcher.recover();
    armScheduled(this);
  }

  stepFacts(q: QuestRow): StepFacts {
    return stepFactsOf(this.runtimeFor(q)?.pipeline.registries.pipelines.get(q.pipeline)?.value.steps ?? [], this.store.steps.list(q.id));
  }

  view(q: QuestRow) {
    return questView(this, q);
  }

  list() {
    return this.store.quests.all().map((q) => this.view(q));
  }

  detail(questId: string) {
    return questDetail(this, questId);
  }

  steps(questId: string) {
    return questSteps(this, questId);
  }

  close(): void {
    this.channelConsume.abort.abort();
    stopJobLoop(this);
    this.watches.stopTimer();
    this.hooks.close();
    this.store.close();
  }
}
