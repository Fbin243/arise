import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  type ActionRegistry as ActionSet,
  type AriseConfig,
  ConfigSchema,
  type Dispatcher,
  type Entry,
  type EventDecl,
  type Layer,
  ModuleSet,
  type QuestExecutor,
  type QuestRow,
  type Registries,
  eventPayloadProblem,
  guardrailRefReport,
  moduleSettings,
  needsRepo,
  routeTable,
  routeTableProblems,
  routeTableWarnings,
} from "@arise/core";
import { API_VERSION } from "@arise/sdk/plugin";
import { sourceRoots } from "../boot/assets.js";
import { loadConfigFile, loadRepoConfig, projectConfigPath, userConfigPath } from "../infra/config-files.js";
import type { LoadedPack } from "../packs/discover.js";
import { type Resolved, resolveRegistries } from "../packs/resolve.js";
import { guardrailEntry } from "../packs/guardrails.js";
import { readPackSettings } from "../packs/settings.js";
import type { Kernel } from "./kernel.js";
import { reloadTriggers } from "./jobs.js";
import type { ServiceOptions } from "./options.js";
import { defaultRepo } from "./workspace-repo.js";
import { statesOf } from "../packs/integration-check.js";

type Declared = { decl: EventDecl } | { problem: string };

function declaredProblem(declared: Declared, payload: Record<string, unknown>): string | null {
  return "problem" in declared ? declared.problem : eventPayloadProblem(declared.decl, payload);
}

export interface QuestRuntime {
  path: string | null;
  config: AriseConfig;
  pipeline: QuestExecutor;
  dispatcher: Dispatcher;
  set: ModuleSet;
  problems: string[];
  packs: LoadedPack[];
}

export interface RepoRuntime extends QuestRuntime {
  id: string;
  path: string;
  name: string;
}

export interface Loaded {
  config: AriseConfig;
  registries: Registries;
  actions: ActionSet;
  set: ModuleSet;
  problems: string[];
  packs: LoadedPack[];
}

export interface ReloadResult {
  applied: boolean;
  problems: string[];
}

interface Staged {
  loaded: Loaded;
  errors: string[];
}

export interface RuntimeFactory {
  base(loaded: Loaded, actions: ActionSet): QuestRuntime;
  repo(path: string, loaded: Loaded): RepoRuntime;
}

export interface ConfigLinks {
  factory: RuntimeFactory;
  repoAdded(path: string): Promise<void>;
}

function overlay<T>(into: Map<string, Entry<T>>, from: Map<string, Entry<T>>, prefix: string): void {
  for (const [id, e] of from) if (e.source === "project") into.set(`${prefix}:${id}`, e);
}

export class ConfigRuntime {
  readonly repos = new Map<string, RepoRuntime>();
  private readonly repoRegistrations = new Set<(repo: RepoRuntime) => void>();
  baseConfig: AriseConfig;
  baseSet: ModuleSet;
  baseRegistries: Registries;
  baseActions: ActionSet;
  basePacks: LoadedPack[];
  baseProblems: string[] = [];
  private baseRt: QuestRuntime | undefined;
  private kernel: Kernel | undefined;
  private links: ConfigLinks | undefined;

  readonly defaultsDir: string;

  constructor(private readonly o: ServiceOptions) {
    this.defaultsDir = o.defaultsDir ?? sourceRoots().defaults;
    this.baseConfig = this.loadBaseConfig();
    this.baseSet = this.setFor(this.baseConfig);
    const resolved = this.resolveFor(null, this.baseSet, this.baseConfig);
    this.baseActions = resolved.actions;
    this.baseRegistries = resolved.registries;
    this.basePacks = resolved.packs;
  }

  resolveFor(
    projectDir: string | null,
    set: ModuleSet,
    config: Pick<AriseConfig, "agents"> & Partial<Pick<AriseConfig, "routes" | "model" | "guardrails">>,
    options: { extraLayers?: Layer[]; eventProblems?: string[] } = {},
  ): Resolved {
    const resolved = resolveRegistries({
      home: this.o.home ?? null,
      projectDir,
      defaultsDir: this.defaultsDir,
      moduleLayers: set.list.filter((entry) => entry.dir !== "").map((entry) => ({ dir: entry.dir, source: entry.source })),
      integrations: statesOf(set.list),
      moduleStates: new Map(set.list.map((entry) => [entry.dir, { enabled: entry.status === "active", problems: entry.problems }])),
      set,
      agentOverrides: config.agents,
      model: config.model,
      apiVersion: API_VERSION,
      ...options,
    });
    const table = routeTable({ routes: config.routes ?? [] }, resolved.registries);
    const refs = guardrailRefReport(
      { configIds: config.guardrails ?? [], softConfig: projectDir === null, r: resolved.registries },
      (id) => guardrailEntry(resolved.packs, this.home, projectDir, id)?.path,
    );
    return {
      ...resolved,
      problems: [...resolved.problems, ...routeTableProblems(table), ...refs.problems],
      warnings: [...resolved.warnings, ...routeTableWarnings(table), ...refs.warnings],
    };
  }

  allPacks(): LoadedPack[] {
    return [this.basePacks, ...[...this.repos.values()].map((rt) => rt.packs)].flat();
  }

  attach(kernel: Kernel): void {
    this.kernel = kernel;
    kernel.bus.validate = (name, payload, repoId) => this.validateEvent(name, payload, repoId);
  }

  boot(links: ConfigLinks): void {
    this.links = links;
    this.reloadBase();
    this.baseRt = links.factory.base(
      {
        config: this.baseConfig,
        registries: this.baseRegistries,
        actions: this.baseActions,
        set: this.baseSet,
        problems: this.baseProblems,
        packs: this.basePacks,
      },
      this.baseActions,
    );
  }

  get workspaceOverride(): string | undefined {
    return this.o.workspace;
  }

  get home(): string | null {
    return this.o.home ?? null;
  }

  get base(): QuestRuntime {
    if (this.baseRt === undefined) throw new Error("engine is not ready");
    return this.baseRt;
  }

  runtimes(): QuestRuntime[] {
    return [this.base, ...this.repos.values()];
  }

  runtimeOf(questId: string): QuestRuntime {
    const q = this.must().store.quests.get(questId);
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
    const q = this.must().store.quests.must(questId);
    const rt = q.repo_id === null ? undefined : this.repos.get(q.repo_id);
    if (rt === undefined) throw new Error(`quest ${questId} has no repository`);
    return rt;
  }

  findRepoByRef(ref: string): RepoRuntime | undefined {
    return [...this.repos.values()].find((r) => r.id === ref || r.name === ref || r.path === ref);
  }

  repoByRef(ref: string): RepoRuntime {
    const hit = this.findRepoByRef(ref);
    if (!hit) throw new Error(`unknown repo ${ref}`);
    return hit;
  }

  repoByPath(path: string): RepoRuntime | undefined {
    return [...this.repos.values()].find((r) => r.path === path);
  }

  resolveRepo(repoRef: string | undefined, pipeline: string | undefined): RepoRuntime | undefined {
    if (repoRef !== undefined && repoRef !== "") return this.repoByRef(repoRef);
    const def = pipeline === undefined ? undefined : this.base.pipeline.registries.pipelines.get(pipeline);
    return def?.enabled === true && needsRepo(this.base.pipeline.actions, def.value) ? defaultRepo(this) : undefined;
  }

  registerRepo(path: string): RepoRuntime {
    const rt = this.link().factory.repo(path, this.loadFor(path));
    this.repos.set(rt.id, rt);
    for (const listener of this.repoRegistrations) listener(rt);
    this.publishRegistries();
    return rt;
  }

  onRepoRegistered(listener: (repo: RepoRuntime) => void): () => void {
    this.repoRegistrations.add(listener);
    return () => this.repoRegistrations.delete(listener);
  }

  async adoptRepo(path: string): Promise<string> {
    const known = this.repoByPath(path);
    if (known !== undefined) return known.id;
    if (!isAbsolute(path) || !existsSync(join(path, ".git"))) throw new Error(`not a git repository: ${path}`);
    const rt = this.registerRepo(path);
    await this.link().repoAdded(path);
    return rt.id;
  }

  loadRepos(): void {
    for (const r of this.must().store.repos.all()) {
      if (existsSync(r.path)) this.registerRepo(r.path);
    }
  }

  reloadBase(): void {
    const k = this.must();
    const config = this.loadBaseConfig();
    const set = this.setFor(config);
    this.applyBase({ config, set, ...this.resolveFor(null, set, config) });
    reloadTriggers(k.store, this.baseRegistries);
  }

  loadFor(path: string): Loaded {
    const { config } = loadRepoConfig(path, this.o.home);
    const set = this.setFor(config, path);
    const resolved = this.resolveFor(path, set, config);
    return { config, registries: resolved.registries, actions: resolved.actions, set, problems: resolved.problems, packs: resolved.packs };
  }

  reloadAll(): string[];
  reloadAll(options: { atomic: true }): ReloadResult;
  reloadAll(options?: { atomic: true }): string[] | ReloadResult {
    if (options?.atomic) return this.reloadAtomic();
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
    reloadTriggers(this.must().store, this.allRegistries());
    this.publishRegistries();
    return problems;
  }

  private stage(path: string | null): Staged {
    const config = path === null ? this.loadBaseConfig() : loadRepoConfig(path, this.o.home).config;
    const set = this.setFor(config, path);
    const resolved = this.resolveFor(path, set, config, { eventProblems: [] });
    return { loaded: { config, set, ...resolved }, errors: resolved.loadProblems };
  }

  private stageChecked(path: string | null): Staged {
    try {
      return this.stage(path);
    } catch (error) {
      const locations: string[] = [];
      if (this.home !== null) locations.push(userConfigPath(this.home));
      if (path !== null) locations.push(projectConfigPath(path));
      throw new Error(`loading ${locations.join(" or ") || "base registry"}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private apply(rt: QuestRuntime, loaded: Loaded): void {
    rt.config = loaded.config;
    rt.set = loaded.set;
    rt.problems = loaded.problems;
    rt.packs = loaded.packs;
    rt.pipeline.reload(loaded.config, loaded.registries, loaded.actions);
  }

  private reloadAtomic(): ReloadResult {
    let base: Staged;
    let repos: Array<Staged & { rt: RepoRuntime }>;
    try {
      base = this.stageChecked(null);
      repos = [...this.repos.values()].map((rt) => ({ rt, ...this.stageChecked(rt.path) }));
    } catch (error) {
      return { applied: false, problems: [error instanceof Error ? error.message : String(error)] };
    }
    const candidates = [base, ...repos];
    const problems = [...new Set(candidates.flatMap((candidate) => candidate.loaded.problems))];
    const errors = candidates.flatMap((candidate) => candidate.errors);
    if (errors.length > 0) return { applied: false, problems: [...new Set([...problems, ...errors])] };
    this.applyBase(base.loaded);
    for (const candidate of repos) this.apply(candidate.rt, candidate.loaded);
    try {
      reloadTriggers(this.must().store, this.allRegistries());
      this.publishRegistries();
    } catch (error) {
      problems.push(`reconciling registry triggers or publication: ${error instanceof Error ? error.message : String(error)}`);
    }
    return { applied: true, problems };
  }

  private applyBase(loaded: Loaded): void {
    this.baseConfig = loaded.config;
    this.baseSet = loaded.set;
    this.baseActions = loaded.actions;
    this.baseRegistries = loaded.registries;
    this.basePacks = loaded.packs;
    this.baseProblems = loaded.problems;
    if (this.baseRt !== undefined) this.apply(this.baseRt, loaded);
  }

  private publishRegistries(): void {
    this.o.onRegistriesReload?.([this.baseRegistries, ...[...this.repos.values()].map((rt) => rt.pipeline.registries)]);
  }

  hasCronProblems(): boolean {
    return [...this.baseProblems, ...[...this.repos.values()].flatMap((rt) => rt.problems)].some((p) => p.includes("cron "));
  }

  moduleSets(): ModuleSet[] {
    return [this.baseSet, ...[...this.repos.values()].map((r) => r.set)];
  }

  private reloadRepo(rt: RepoRuntime): void {
    this.apply(rt, this.loadFor(rt.path));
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

  private validateEvent(name: string, payload: Record<string, unknown>, repoId?: string): string | null {
    if (name === "request.received" || name === "request.rejected") return null;
    if (/^(?:quest|arise|hook|cron|watch)\./.test(name)) return null;
    const declared = this.declaredEvent(name, repoId);
    if (name.startsWith("custom.")) return declared === undefined ? null : declaredProblem(declared, payload);
    for (const set of this.moduleSets()) {
      const entry = set.event(name);
      if (entry === undefined) continue;
      const r = entry.schema.safeParse(payload);
      return r.success ? null : r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    }
    if (declared !== undefined) return declaredProblem(declared, payload);
    return `undeclared event (declare it in an integration or an events/${name}.yaml file, or use the custom. prefix)`;
  }

  private declaredEvent(name: string, repoId: string | undefined): Declared | undefined {
    const own = repoId === undefined ? undefined : this.repos.get(repoId);
    if (own !== undefined) {
      const decl = own.pipeline.actions.eventDecl(name);
      return decl === undefined ? undefined : { decl };
    }
    const base = this.baseActions.eventDecl(name);
    if (base !== undefined) return { decl: base };
    const found = [...this.repos.values()].flatMap((rt) => {
      const decl = rt.pipeline.actions.eventDecl(name);
      return decl === undefined ? [] : [{ project: rt.name, decl }];
    });
    const [first, ...rest] = found;
    if (first === undefined) return undefined;
    if (rest.every((other) => isDeepStrictEqual(other.decl.definition, first.decl.definition))) return { decl: first.decl };
    const projects = found
      .map((entry) => entry.project)
      .sort()
      .join(", ");
    return {
      problem: `${name} is declared differently by projects ${projects}; emit it from a quest of one project or declare it once in the user layer`,
    };
  }

  private loadBaseConfig(): AriseConfig {
    const loaded = this.o.home === undefined ? { config: ConfigSchema.parse({}) } : loadConfigFile(userConfigPath(this.o.home));
    return loaded.config;
  }

  private setFor(config: AriseConfig, projectDir: string | null = null): ModuleSet {
    const host = this.o.modules;
    return host === undefined ? new ModuleSet([]) : host.setFor(moduleSettings(config), readPackSettings(this.home, projectDir).settings);
  }

  private must(): Kernel {
    if (this.kernel === undefined) throw new Error("config runtime is not attached");
    return this.kernel;
  }

  private link(): ConfigLinks {
    if (this.links === undefined) throw new Error("config runtime is not booted");
    return this.links;
  }
}
