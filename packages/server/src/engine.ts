import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parse } from "yaml";
import {
  ConfigSchema,
  Dispatcher,
  KindRegistry,
  Lifecycle,
  Pipeline,
  Store,
  type StepFacts,
  displayOf,
  laneFor,
  stepFactsOf,
  loadRegistries,
  parseQuestions,
  planWorktreeSwitch,
  standardLayers,
  type AriseConfig,
  type Ports,
  type QuestRow,
  type WorktreeListItem,
  type WorktreeSwitchPlan,
} from "@arise/core";

export interface RepoRuntime {
  id: string;
  path: string;
  name: string;
  config: AriseConfig;
  pipeline: Pipeline;
  dispatcher: Dispatcher;
}

export interface EngineOptions {
  dbPath: string;
  ports: Ports;
  stopFile: string;
  home?: string;
  namer?: (prompt: string) => Promise<string | null>;
}

function isPlain(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function deepMerge(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) {
    const prev = out[k];
    out[k] = isPlain(prev) && isPlain(v) ? deepMerge(prev, v) : v;
  }
  return out;
}

export function readYamlFile(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  const doc: unknown = parse(readFileSync(file, "utf8"));
  return isPlain(doc) ? doc : {};
}

export function userConfigPath(home: string): string {
  return join(home, "config.yaml");
}

export function projectConfigPath(repoPath: string): string {
  return join(repoPath, ".arise", "config.yaml");
}

export function loadRepoConfig(path: string, home?: string): AriseConfig {
  const user = home === undefined ? {} : readYamlFile(userConfigPath(home));
  return ConfigSchema.parse(deepMerge(user, readYamlFile(projectConfigPath(path))));
}

export class Engine {
  readonly store: Store;
  readonly life: Lifecycle;
  readonly repos = new Map<string, RepoRuntime>();
  readonly kinds = new KindRegistry();

  constructor(private readonly o: EngineOptions) {
    this.store = new Store(o.dbPath);
    this.life = new Lifecycle(this.store);
  }

  get ports(): Ports {
    return this.o.ports;
  }

  get home(): string | null {
    return this.o.home ?? null;
  }

  loadFor(path: string): { config: AriseConfig; registries: ReturnType<typeof loadRegistries> } {
    const config = loadRepoConfig(path, this.o.home);
    return { config, registries: loadRegistries(standardLayers(this.o.home ?? null, path), config.agents) };
  }

  reloadRepo(rt: RepoRuntime): void {
    const { config, registries } = this.loadFor(rt.path);
    rt.config = config;
    rt.pipeline.reload(config, registries);
  }

  reloadAll(): string[] {
    const problems: string[] = [];
    for (const rt of this.repos.values()) {
      try {
        this.reloadRepo(rt);
      } catch (e) {
        problems.push(`${rt.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return problems;
  }

  registerRepo(path: string): RepoRuntime {
    const { config, registries } = this.loadFor(path);
    const id = this.store.addRepo(path, basename(path));
    const pipeline = new Pipeline({
      registries,
      kinds: this.kinds,
      store: this.store,
      life: this.life,
      ports: this.o.ports,
      config,
      stopFileExists: () => existsSync(this.o.stopFile),
    });
    const dispatcher = new Dispatcher(this.store, this.life, pipeline, this.o.ports, {
      maxConcurrent: config.limits.maxConcurrent,
      maxRevisions: config.plan.maxRevisionRounds,
    });
    const rt: RepoRuntime = { id, path, name: basename(path), config, pipeline, dispatcher };
    this.repos.set(id, rt);
    return rt;
  }

  loadRepos(): void {
    for (const r of this.store.repos()) {
      if (existsSync(r.path)) this.registerRepo(r.path);
    }
  }

  runtimeOf(questId: string): RepoRuntime {
    const q = this.store.quest(questId);
    if (!q) throw new Error(`unknown quest ${questId}`);
    const rt = this.repos.get(q.repo_id);
    if (!rt) throw new Error(`repo not loaded for quest ${questId}`);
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

  async quest(repoRef: string, prompt: string, planMode?: "grill" | "direct" | "auto", pipelineId?: string): Promise<string> {
    const rt = this.repoByRef(repoRef);
    const pipeline = pipelineId ?? rt.config.pipeline;
    if (!rt.pipeline.registries.pipelines.get(pipeline)?.enabled) throw new Error(`unknown or disabled pipeline ${pipeline}`);
    const id = this.life.createQuest(rt.id, prompt, pipeline);
    if (planMode !== undefined) this.life.setPlanMode(id, planMode);
    if (this.o.namer) {
      const slug = await this.o.namer(prompt).catch(() => null);
      if (slug) this.life.rename(id, slug);
    }
    rt.dispatcher.enqueue(id);
    return id;
  }

  async approve(questId: string): Promise<void> {
    const rt = this.runtimeOf(questId);
    if (this.store.mustQuest(questId).plan_state === "approval") rt.dispatcher.approvePlan(questId);
    else if (this.store.pr(questId) === undefined && !rt.pipeline.awaitingApproval(questId)) {
      throw new Error("nothing to approve: the plan is not awaiting approval and there is no PR; reply with guidance or retry");
    } else await rt.pipeline.approveMerge(questId);
  }

  resume(questId: string, text: string): void {
    this.runtimeOf(questId).dispatcher.resume(questId, text);
  }

  answer(questId: string, text: string): void {
    this.runtimeOf(questId).dispatcher.answer(questId, text);
  }

  feedback(questId: string, text: string): void {
    this.runtimeOf(questId).dispatcher.feedback(questId, text);
  }

  async reply(questPrefix: string, text: string): Promise<void> {
    const q = this.store.quests().find((x) => x.id.startsWith(questPrefix));
    if (!q) throw new Error(`unknown quest ${questPrefix}`);
    if (q.plan_state === "asking") this.answer(q.id, text);
    else if (q.plan_state === "approval") this.feedback(q.id, text);
    else if (q.needs_human) this.resume(q.id, text);
    else await this.steer(q.id, text);
  }

  accept(questId: string): void {
    this.answer(questId, "yes all");
  }

  async reject(questId: string): Promise<void> {
    await this.stop(questId, "rejected by human");
  }

  async stop(questId: string, reason = "stopped by human"): Promise<void> {
    const q = this.store.quest(questId);
    if (!q) throw new Error(`unknown quest ${questId}`);
    if (q.session_id) await this.o.ports.runtime.abort(q.session_id).catch(() => undefined);
    this.life.terminate(questId, reason);
  }

  private worktreesInUse(q: QuestRow): Map<string, string> {
    const used = new Map<string, string>();
    for (const other of this.store.quests()) {
      const inProgress = other.terminated === 0 && other.merged === 0;
      if (other.id !== q.id && other.repo_id === q.repo_id && inProgress && other.worktree !== null) used.set(other.worktree, other.id);
    }
    return used;
  }

  async worktrees(questId: string): Promise<WorktreeListItem[]> {
    const q = this.store.mustQuest(questId);
    const used = this.worktreesInUse(q);
    const list = await this.o.ports.workspace.list(this.runtimeOf(questId).path);
    return list.map((w) => ({ ...w, current: w.dir === q.worktree, usedBy: used.get(w.dir) ?? null }));
  }

  async switchWorktree(questId: string, target: string, confirm: boolean): Promise<WorktreeSwitchPlan> {
    const q = this.store.mustQuest(questId);
    const rt = this.runtimeOf(questId);
    const worktrees = await this.o.ports.workspace.list(rt.path);
    const dirty = q.worktree === null ? false : await this.o.ports.workspace.isDirty(q.worktree).catch(() => false);
    const plan = planWorktreeSwitch({
      quest: q,
      hasPr: this.store.pr(questId) !== undefined,
      worktrees,
      target,
      baseBranch: rt.config.merge.baseBranch,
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

  reArise(questId: string): void {
    this.runtimeOf(questId).dispatcher.reArise(questId);
  }

  async steer(questId: string, text: string): Promise<void> {
    const rt = this.runtimeOf(questId);
    if (this.store.mustQuest(questId).needs_human) {
      this.resume(questId, text);
      return;
    }
    this.life.nudge(questId, rt.pipeline.steerTarget(questId), text, `steer:${Date.now()}`);
    if (this.store.pr(questId)) await rt.pipeline.advance(questId);
  }

  async recover(): Promise<void> {
    for (const rt of this.repos.values()) await rt.dispatcher.recover();
  }

  async reconcileAll(): Promise<void> {
    for (const rt of this.repos.values()) await rt.dispatcher.reconcileAll();
  }

  async onPrEvent(repoPath: string, prNumber: number): Promise<void> {
    const rt = this.repoByPath(repoPath);
    if (rt) await rt.dispatcher.onPrEvent(repoPath, prNumber);
  }

  async postMergeFailure(repoPath: string, reason: string, sinceMs = 30 * 60_000): Promise<string[]> {
    const rt = this.repoByPath(repoPath);
    if (rt === undefined) return [];
    const cutoff = Date.now() - sinceMs;
    const hit = this.store.quests().filter((q) => q.repo_id === rt.id && q.merged > 0 && q.updated_at >= cutoff);
    for (const q of hit) await rt.pipeline.postMergeFailed(q.id, reason);
    return hit.map((q) => q.id);
  }

  stepFacts(q: QuestRow): StepFacts {
    const def = this.repos.get(q.repo_id)?.pipeline.registries.pipelines.get(q.pipeline)?.value;
    return stepFactsOf(def?.steps ?? [], this.store.steps(q.id));
  }

  view(q: QuestRow) {
    const facts = this.stepFacts(q);
    return {
      id: q.id,
      repoId: q.repo_id,
      title: q.title,
      branch: q.branch,
      worktree: q.worktree,
      slug: q.slug,
      stage: q.stage,
      activity: q.activity,
      status: displayOf(this.store, q.id, facts),
      lane: laneFor(this.store, q.id, facts),
      needsHumanReason: q.needs_human_reason,
      planState: q.plan_state,
      planText: q.plan_text,
      pendingQuestions: q.plan_state === "asking" ? q.pending_questions : null,
      questions: q.plan_state === "asking" ? parseQuestions(q.pending_questions ?? "") : [],
      questionRounds: q.question_rounds,
      revisionRounds: q.revision_rounds,
      fixLoops: q.fix_loops,
      costUsd: this.store.costOfQuest(q.id),
      pr: this.store.pr(q.id) ?? null,
      createdAt: q.created_at,
      startedAt: q.started_at,
      updatedAt: q.updated_at,
    };
  }

  list() {
    return this.store.quests().map((q) => this.view(q));
  }

  detail(questId: string) {
    const q = this.store.quest(questId);
    if (!q) return null;
    const costs = this.store.db
      .prepare("SELECT agent, SUM(usd) AS usd, SUM(tokens) AS tokens, COUNT(*) AS runs FROM costs WHERE quest_id = ? GROUP BY agent")
      .all(questId);
    const verify = this.store.db
      .prepare("SELECT ok, summary, created_at FROM verify_runs WHERE quest_id = ? ORDER BY created_at")
      .all(questId);
    return {
      ...this.view(q),
      prompt: q.prompt,
      sessionId: q.session_id,
      pipeline: q.pipeline,
      events: this.store.events(questId),
      costs,
      verify,
      steps: this.steps(questId),
    };
  }

  steps(questId: string) {
    const q = this.store.mustQuest(questId);
    const def = this.repos.get(q.repo_id)?.pipeline.registries.pipelines.get(q.pipeline)?.value;
    const rows = new Map(this.store.steps(questId).map((r) => [r.step_id, r]));
    const known = (def?.steps ?? []).map((s) => {
      const r = rows.get(s.id);
      rows.delete(s.id);
      return {
        id: s.id,
        kind: s.kind,
        stage: s.stage ?? s.id,
        bot: s.bot ?? null,
        needs: s.needs,
        status: r?.status ?? "pending",
        attempts: r?.attempts ?? 0,
        detail: r?.detail ?? null,
        updatedAt: r?.updated_at ?? null,
      };
    });
    const orphans = [...rows.values()].map((r) => ({
      id: r.step_id,
      kind: null,
      stage: r.step_id,
      bot: null,
      needs: [],
      status: r.status,
      attempts: r.attempts,
      detail: r.detail,
      updatedAt: r.updated_at,
    }));
    return [...known, ...orphans];
  }

  close(): void {
    this.store.close();
  }
}
