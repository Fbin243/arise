import { existsSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import {
  ConfigSchema,
  integrationSettings,
  CronService,
  Dispatcher,
  EventBus,
  IntegrationSet,
  KindRegistry,
  Lifecycle,
  Pipeline,
  Store,
  WatchService,
  type StepFacts,
  type StepSignal,
  loadRegistriesUnchecked,
  applyAgentOverrides,
  DEFAULTS_DIR,
  validatePipeline,
  validateRegistries,
  planWorktreeSwitch,
  standardLayers,
  stepFactsOf,
  type AriseConfig,
  type Ports,
  type QuestRow,
  type Registries,
  type WorktreeListItem,
  type WorktreeSwitchPlan,
} from "@arise/core";
import { loadRepoConfig, readYamlFile, userConfigPath } from "./config-files.js";
import { createCronExecutor } from "./cron-exec.js";
import { cronJobs } from "./cron-jobs.js";
import { backgroundSpecs, findWatcher } from "./watch-defs.js";
import { createWatchExecutor } from "./watch-exec.js";
import { questDetail, questView } from "./quest-view.js";
import { questSteps } from "./quest-steps.js";
import type { IntegrationHost } from "./integration-host.js";
import { HookState } from "./webhook-state.js";

export interface RepoRuntime {
  id: string;
  path: string;
  name: string;
  config: AriseConfig;
  pipeline: Pipeline;
  dispatcher: Dispatcher;
  set: IntegrationSet;
  problems: string[];
}

export interface EngineOptions {
  dbPath: string;
  ports: Ports;
  stopFile: string;
  home?: string;
  integrations?: IntegrationHost;
  namer?: (prompt: string) => Promise<string | null>;
  tickMs?: number;
  random?: () => number;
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
  baseSet: IntegrationSet;
  baseRegistries: Registries;
  baseProblems: string[] = [];
  repoAddedHook: (path: string) => Promise<void> = () => Promise.resolve();

  constructor(private readonly o: EngineOptions) {
    this.store = new Store(o.dbPath, { outputKeys: o.integrations?.outputKeys() ?? [] });
    this.life = new Lifecycle(this.store);
    this.bus = new EventBus(this.store);
    this.baseConfig = this.o.home === undefined ? ConfigSchema.parse({}) : ConfigSchema.parse(readYamlFile(userConfigPath(this.o.home)));
    this.baseSet = this.setFor(this.baseConfig);
    this.baseRegistries = loadRegistriesUnchecked(standardLayers(o.home ?? null, null, DEFAULTS_DIR, this.baseSet.layers())).registries;
    this.bus.validate = (name, payload) => this.validateEvent(name, payload);
    this.bus.on("*", () => {
      void this.advanceWaiting();
    });
    this.cron = new CronService(this.store, {
      list: () => cronJobs(this),
      execute: createCronExecutor(this),
    });
    this.watches = new WatchService(this.store, {
      execute: createWatchExecutor(this),
      active: (i) => findWatcher(this, i.watcherId, i.questId)?.entry.enabled === true,
    });
    this.reloadBase();
  }

  repoAdded(path: string): Promise<void> {
    return this.repoAddedHook(path);
  }

  get ports(): Ports {
    return this.o.ports;
  }

  get home(): string | null {
    return this.o.home ?? null;
  }

  get integrations(): IntegrationHost | undefined {
    return this.o.integrations;
  }

  private setFor(config: AriseConfig): IntegrationSet {
    const host = this.o.integrations;
    return host === undefined ? new IntegrationSet([]) : host.setFor(integrationSettings(config));
  }

  reloadBase(): void {
    this.baseConfig = this.o.home === undefined ? ConfigSchema.parse({}) : ConfigSchema.parse(readYamlFile(userConfigPath(this.o.home)));
    this.baseSet = this.setFor(this.baseConfig);
    const kinds = new KindRegistry(this.baseSet);
    const { registries, problems } = loadRegistriesUnchecked(
      standardLayers(this.o.home ?? null, null, DEFAULTS_DIR, this.baseSet.layers()),
    );
    this.baseRegistries = { ...registries, bots: applyAgentOverrides(registries.bots, this.baseConfig.agents) };
    this.baseProblems = [...problems, ...validateRegistries(this.baseRegistries, kinds.sets())];
  }

  private validateEvent(name: string, payload: Record<string, unknown>): string | null {
    if (name.startsWith("quest.") || name.startsWith("custom.") || name.startsWith("arise.")) return null;
    const sets = [this.baseSet, ...[...this.repos.values()].map((r) => r.set)];
    for (const set of sets) {
      const entry = set.event(name);
      if (entry === undefined) continue;
      const r = entry.schema.safeParse(payload);
      return r.success ? null : r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    }
    return `undeclared event (declare it in an integration or use the custom. prefix)`;
  }

  loadFor(path: string): { config: AriseConfig; registries: Registries; set: IntegrationSet; problems: string[] } {
    const config = loadRepoConfig(path, this.o.home);
    const set = this.setFor(config);
    const kinds = new KindRegistry(set);
    const loaded = loadRegistriesUnchecked(standardLayers(this.o.home ?? null, path, DEFAULTS_DIR, set.layers()));
    const registries = { ...loaded.registries, bots: applyAgentOverrides(loaded.registries.bots, config.agents) };
    return { config, registries, set, problems: [...loaded.problems, ...validateRegistries(registries, kinds.sets())] };
  }

  reloadRepo(rt: RepoRuntime): void {
    const { config, registries, set, problems } = this.loadFor(rt.path);
    rt.config = config;
    rt.set = set;
    rt.problems = problems;
    rt.pipeline.reload(config, registries, new KindRegistry(set));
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
    const broken = [...this.baseProblems, ...[...this.repos.values()].flatMap((rt) => rt.problems)].some((p) => p.includes("cron "));
    this.watches.reconcile(backgroundSpecs(this), !broken);
    return problems;
  }

  async reconcileIntegrations(): Promise<void> {
    await this.o.integrations?.reconcile([this.baseSet, ...[...this.repos.values()].map((r) => r.set)]);
  }

  registerRepo(path: string): RepoRuntime {
    const { config, registries, set, problems } = this.loadFor(path);
    const id = this.store.repos.add(path, basename(path));
    const pipeline = new Pipeline({
      registries,
      kinds: new KindRegistry(set),
      bus: this.bus,
      polls: this.cron,
      env: (name) => process.env[name],
      home: this.o.home ?? null,
      store: this.store,
      life: this.life,
      ports: this.o.ports,
      config,
      stopFileExists: () => existsSync(this.o.stopFile),
      useRepo: (target) => this.adoptRepo(target),
      ...(this.o.tickMs === undefined ? {} : { watchdogTickMs: this.o.tickMs }),
      ...(this.o.random === undefined ? {} : { random: this.o.random }),
    });
    const dispatcher = new Dispatcher(this.store, this.life, pipeline, { maxConcurrent: config.limits.maxConcurrent, repoId: id });
    const rt: RepoRuntime = { id, path, name: basename(path), config, pipeline, dispatcher, set, problems };
    this.repos.set(id, rt);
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

  runtimeOf(questId: string): RepoRuntime {
    const q = this.store.quests.get(questId);
    if (!q) throw new Error(`unknown quest ${questId}`);
    const rt = this.runtimeFor(q);
    if (!rt) throw new Error(`repo not loaded for quest ${questId}`);
    return rt;
  }

  runtimeFor(q: Pick<QuestRow, "repo_id"> | undefined): RepoRuntime | undefined {
    return q === undefined || q.repo_id === null ? undefined : this.repos.get(q.repo_id);
  }

  repoByRef(ref: string): RepoRuntime {
    const hit = [...this.repos.values()].find((r) => r.id === ref || r.name === ref || r.path === ref);
    if (!hit) throw new Error(`unknown repo ${ref}`);
    return hit;
  }

  repoByPath(path: string): RepoRuntime | undefined {
    return [...this.repos.values()].find((r) => r.path === path);
  }

  async quest(
    repoRef: string,
    prompt: string,
    opts: { pipeline?: string; facts?: Record<string, unknown>; parent?: string } = {},
  ): Promise<string> {
    const rt = this.repoByRef(repoRef);
    const pipeline = opts.pipeline ?? rt.config.pipeline ?? this.defaultPipeline(rt);
    if (pipeline === undefined) throw new Error("no pipeline given and no default pipeline configured");
    const def = rt.pipeline.registries.pipelines.get(pipeline);
    if (!def?.enabled) throw new Error(`unknown or disabled pipeline ${pipeline}`);
    const problems = validatePipeline(def.value, rt.pipeline.registries, rt.pipeline.kinds.sets());
    if (problems.length > 0) throw new Error(`pipeline ${pipeline} is invalid:\n${problems.map((p) => `- ${p}`).join("\n")}`);
    const id = this.life.createQuest(rt.id, prompt, pipeline, opts.facts, opts.parent);
    if (this.o.namer) {
      const slug = await this.o.namer(prompt).catch(() => null);
      if (slug) this.life.rename(id, slug);
    }
    rt.dispatcher.enqueue(id);
    return id;
  }

  private defaultPipeline(rt: RepoRuntime): string | undefined {
    for (const ext of rt.set.active) {
      const id = ext.def?.defaultPipeline;
      if (id !== undefined && rt.pipeline.registries.pipelines.get(id)?.enabled) return id;
    }
    return undefined;
  }

  async signal(questId: string, signal: StepSignal): Promise<void> {
    await this.runtimeOf(questId).dispatcher.signal(questId, signal);
  }

  approve(questId: string): Promise<void> {
    return this.signal(questId, { kind: "approve" });
  }

  resume(questId: string, text: string): void {
    this.runtimeOf(questId).dispatcher.resume(questId, text);
  }

  answer(questId: string, text: string): Promise<void> {
    return this.signal(questId, { kind: "answer", text });
  }

  feedback(questId: string, text: string): Promise<void> {
    return this.signal(questId, { kind: "feedback", text });
  }

  async reply(questPrefix: string, text: string): Promise<void> {
    const q = this.store.quests.all().find((x) => x.id.startsWith(questPrefix));
    if (!q) throw new Error(`unknown quest ${questPrefix}`);
    if (q.needs_human) this.resume(q.id, text);
    else await this.steerOrSignal(q.id, text);
  }

  private async steerOrSignal(questId: string, text: string): Promise<void> {
    const attempts: StepSignal[] = [
      { kind: "answer", text },
      { kind: "feedback", text },
    ];
    for (const signal of attempts) {
      const out = await this.runtimeOf(questId).pipeline.signal(questId, signal);
      if (out.ok) {
        if (out.rerun) this.runtimeOf(questId).dispatcher.enqueue(questId);
        return;
      }
    }
    await this.steer(questId, text);
  }

  accept(questId: string): Promise<void> {
    return this.signal(questId, { kind: "accept" });
  }

  async reject(questId: string): Promise<void> {
    await this.stop(questId, "rejected by human");
  }

  async stop(questId: string, reason = "stopped by human"): Promise<void> {
    const q = this.store.quests.get(questId);
    if (!q) throw new Error(`unknown quest ${questId}`);
    if (q.session_id) await this.o.ports.runtime.abort(q.session_id).catch(() => undefined);
    this.cron.dropQuest(questId);
    this.watches.stopQuest(questId, "quest stopped");
    this.life.terminate(questId, reason);
    for (const rt of this.repos.values()) rt.pipeline.interrupt(questId, reason);
  }

  private worktreesInUse(q: QuestRow): Map<string, string> {
    const used = new Map<string, string>();
    for (const other of this.store.quests.all()) {
      const inProgress = other.terminated === 0 && other.completed === 0;
      if (other.id !== q.id && other.repo_id === q.repo_id && inProgress && other.worktree !== null) used.set(other.worktree, other.id);
    }
    return used;
  }

  async worktrees(questId: string): Promise<WorktreeListItem[]> {
    const q = this.store.quests.must(questId);
    const used = this.worktreesInUse(q);
    const list = await this.o.ports.workspace.list(this.runtimeOf(questId).path);
    return list.map((w) => ({ ...w, current: w.dir === q.worktree, usedBy: used.get(w.dir) ?? null }));
  }

  async switchWorktree(questId: string, target: string, confirm: boolean): Promise<WorktreeSwitchPlan> {
    const q = this.store.quests.must(questId);
    const rt = this.runtimeOf(questId);
    const worktrees = await this.o.ports.workspace.list(rt.path);
    const dirty = q.worktree === null ? false : await this.o.ports.workspace.isDirty(q.worktree).catch(() => false);
    const plan = planWorktreeSwitch({
      quest: q,
      worktrees,
      target,
      baseBranch: rt.config.workspace.baseBranch,
      usedByOthers: new Set(this.worktreesInUse(q).keys()),
      dirty,
      confirm,
    });
    if (plan.kind !== "switch") return plan;
    if (plan.abort && q.session_id) await this.o.ports.runtime.abort(q.session_id).catch(() => undefined);
    this.life.switchWorktree(questId, plan.dir, plan.branch);
    if (plan.abort) this.life.needsHuman(questId, "worktree switched");
    return plan;
  }

  reArise(questId: string, opts: { fromStart?: boolean } = {}): void {
    this.runtimeOf(questId).dispatcher.reArise(questId, opts);
  }

  controls(questId: string) {
    return this.runtimeOf(questId).dispatcher.controls;
  }

  startTimers(): void {
    for (const rt of this.repos.values()) rt.dispatcher.startTimer();
  }

  async steer(questId: string, text: string): Promise<void> {
    if (this.store.quests.must(questId).needs_human) {
      this.resume(questId, text);
      return;
    }
    const rt = this.runtimeOf(questId);
    const gate = await rt.pipeline.signal(questId, { kind: "feedback", text });
    if (gate.ok) {
      if (gate.rerun) rt.dispatcher.enqueue(questId);
      return;
    }
    this.bus.emit("quest.steer", { quest: questId, text }, { key: `steer:${questId}:${this.store.id()}`, source: "user" });
  }

  async recover(): Promise<void> {
    for (const rt of this.repos.values()) await rt.dispatcher.recover();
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
    for (const rt of this.repos.values()) rt.dispatcher.stopTimer();
    this.watches.stopTimer();
    this.hooks.close();
    this.store.close();
  }
}
