import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  Dispatcher,
  Lifecycle,
  Pipeline,
  Store,
  displayOf,
  laneFor,
  loadRegistries,
  parseConfig,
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

export function loadRepoConfig(path: string): AriseConfig {
  const file = join(path, ".arise", "config.yaml");
  return parseConfig(existsSync(file) ? readFileSync(file, "utf8") : "");
}

export class Engine {
  readonly store: Store;
  readonly life: Lifecycle;
  readonly repos = new Map<string, RepoRuntime>();

  constructor(private readonly o: EngineOptions) {
    this.store = new Store(o.dbPath);
    this.life = new Lifecycle(this.store);
  }

  get ports(): Ports {
    return this.o.ports;
  }

  registerRepo(path: string): RepoRuntime {
    const config = loadRepoConfig(path);
    const registries = loadRegistries(standardLayers(this.o.home ?? null, path), config.agents);
    const id = this.store.addRepo(path, basename(path));
    const pipeline = new Pipeline({
      registries,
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

  async quest(repoRef: string, prompt: string, planMode?: "grill" | "direct" | "auto"): Promise<string> {
    const rt = this.repoByRef(repoRef);
    const id = this.life.createQuest(rt.id, prompt, rt.config.pipeline);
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

  view(q: QuestRow) {
    return {
      id: q.id,
      repoId: q.repo_id,
      title: q.title,
      branch: q.branch,
      worktree: q.worktree,
      slug: q.slug,
      stage: q.stage,
      activity: q.activity,
      status: displayOf(this.store, q.id),
      lane: laneFor(this.store, q.id),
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
      events: this.store.events(questId),
      costs,
      verify,
    };
  }

  close(): void {
    this.store.close();
  }
}
