import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  Dispatcher,
  Lifecycle,
  Pipeline,
  Store,
  displayOf,
  laneFor,
  parseConfig,
  type AriseConfig,
  type Ports,
  type QuestRow,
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
    const id = this.store.addRepo(path, basename(path));
    const pipeline = new Pipeline({
      store: this.store,
      life: this.life,
      ports: this.o.ports,
      config,
      stopFileExists: () => existsSync(this.o.stopFile),
    });
    const dispatcher = new Dispatcher(this.store, this.life, pipeline, this.o.ports, config.limits.maxConcurrent);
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

  async quest(repoRef: string, prompt: string): Promise<string> {
    const rt = this.repoByRef(repoRef);
    const id = this.life.createQuest(rt.id, prompt);
    if (this.o.namer) {
      const slug = await this.o.namer(prompt).catch(() => null);
      if (slug) this.life.rename(id, slug);
    }
    rt.dispatcher.enqueue(id);
    return id;
  }

  async approve(questId: string): Promise<void> {
    await this.runtimeOf(questId).pipeline.approveMerge(questId);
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

  reArise(questId: string): void {
    this.runtimeOf(questId).dispatcher.reArise(questId);
  }

  async steer(questId: string, text: string): Promise<void> {
    const rt = this.runtimeOf(questId);
    this.life.nudge(questId, "igris", text, `steer:${Date.now()}`);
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
      slug: q.slug,
      stage: q.stage,
      activity: q.activity,
      status: displayOf(this.store, q.id),
      lane: laneFor(this.store, q.id),
      needsHumanReason: q.needs_human_reason,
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
      worktree: q.worktree,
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
