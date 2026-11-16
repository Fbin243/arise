import type { Lifecycle } from "./lifecycle.js";
import type { Pipeline } from "./pipeline.js";
import type { Ports } from "./ports.js";
import type { Store } from "./store.js";

export class Dispatcher {
  private readonly queue: string[] = [];
  private readonly running = new Set<string>();
  private readonly idleWaiters: (() => void)[] = [];

  constructor(
    private readonly store: Store,
    private readonly life: Lifecycle,
    private readonly pipeline: Pipeline,
    private readonly ports: Ports,
    private readonly maxConcurrent: number,
  ) {}

  quest(repoId: string, prompt: string): string {
    const id = this.life.createQuest(repoId, prompt);
    this.enqueue(id);
    return id;
  }

  enqueue(questId: string): void {
    if (this.running.has(questId) || this.queue.includes(questId)) return;
    this.queue.push(questId);
    this.pump();
  }

  reArise(questId: string): void {
    this.life.resolveHuman(questId);
    this.enqueue(questId);
  }

  private pump(): void {
    while (this.running.size < this.maxConcurrent) {
      const id = this.queue.shift();
      if (id === undefined) return;
      this.running.add(id);
      void this.pipeline
        .run(id)
        .catch(() => undefined)
        .finally(() => {
          this.running.delete(id);
          this.pump();
          if (!this.running.size && !this.queue.length) this.idleWaiters.splice(0).forEach((f) => f());
        });
    }
  }

  idle(): Promise<void> {
    if (!this.running.size && !this.queue.length) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  async recover(): Promise<void> {
    for (const q of this.store.quests()) {
      if (q.merged || q.terminated || q.needs_human) continue;
      if (q.stage === "queued") this.enqueue(q.id);
      else if (this.store.pr(q.id)) await this.reconcileOne(q.id);
      else this.life.needsHuman(q.id, "interrupted by daemon restart");
    }
  }

  async reconcileOne(questId: string): Promise<void> {
    const pr = this.store.pr(questId);
    const q = this.store.quest(questId);
    if (!pr || !q || q.merged || q.terminated) return;
    try {
      const snap = await this.ports.vcs.getPr(this.store.mustRepo(q.repo_id).path, pr.number);
      this.life.recordPr(questId, snap);
      await this.pipeline.advance(questId);
    } catch (e) {
      this.life.event(questId, "reconcile_error", e instanceof Error ? e.message : "unknown error");
    }
  }

  async reconcileAll(): Promise<void> {
    for (const q of this.store.quests()) await this.reconcileOne(q.id);
  }

  async onPrEvent(repoPath: string, prNumber: number): Promise<void> {
    const row = this.store.db
      .prepare(
        "SELECT p.quest_id AS id FROM prs p JOIN quests q ON q.id = p.quest_id JOIN repos r ON r.id = q.repo_id WHERE r.path = ? AND p.number = ?",
      )
      .get(repoPath, prNumber) as { id: string } | undefined;
    if (row) await this.reconcileOne(row.id);
  }
}
