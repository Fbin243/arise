import type { StepSignal } from "@arise/sdk";
import type { Lifecycle } from "./lifecycle.js";
import type { Pipeline } from "./pipeline.js";
import type { Store } from "./store.js";

export class Dispatcher {
  private readonly queue: string[] = [];
  private readonly running = new Set<string>();
  private readonly guidance = new Map<string, string>();
  private readonly idleWaiters: (() => void)[] = [];

  constructor(
    private readonly store: Store,
    private readonly life: Lifecycle,
    private readonly pipeline: Pipeline,
    private readonly limits: { maxConcurrent: number },
  ) {}

  quest(repoId: string, prompt: string, pipelineId: string, facts: Record<string, unknown> = {}): string {
    const id = this.life.createQuest(repoId, prompt, pipelineId, facts);
    this.enqueue(id);
    return id;
  }

  enqueue(questId: string): void {
    if (this.running.has(questId) || this.queue.includes(questId)) return;
    this.queue.push(questId);
    this.pump();
  }

  async signal(questId: string, signal: StepSignal): Promise<void> {
    const out = await this.pipeline.signal(questId, signal);
    if (!out.ok) throw new Error(out.error ?? "signal rejected");
    if (out.rerun) this.enqueue(questId);
  }

  reArise(questId: string): void {
    this.life.resolveHuman(questId);
    this.guidance.delete(questId);
    this.enqueue(questId);
  }

  resume(questId: string, text: string): void {
    const q = this.store.mustQuest(questId);
    if (q.terminated || q.completed) throw new Error("quest is already finished");
    if (!q.needs_human && !this.guidance.has(questId)) throw new Error("quest is not blocked");
    const earlier = this.guidance.get(questId);
    this.guidance.set(questId, earlier === undefined ? text : `${earlier}\n${text}`);
    this.enqueue(questId);
  }

  private start(id: string): Promise<void> {
    const text = this.guidance.get(id);
    if (text === undefined) return this.pipeline.run(id);
    this.guidance.delete(id);
    return this.pipeline.resume(id, text);
  }

  private pump(): void {
    while (this.running.size < this.limits.maxConcurrent) {
      const id = this.queue.shift();
      if (id === undefined) return;
      this.running.add(id);
      void this.start(id)
        .catch(() => undefined)
        .finally(() => {
          this.running.delete(id);
          if (this.guidance.has(id) && !this.queue.includes(id)) this.queue.push(id);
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
      if (q.completed || q.terminated || q.needs_human) continue;
      if (this.store.fact(q.id, "rerun") === true || q.stage === "queued") {
        this.enqueue(q.id);
        continue;
      }
      const statuses = new Set(this.store.steps(q.id).map((s) => s.status));
      if (statuses.has("wait")) await this.advance(q.id);
      else if (statuses.has("halted")) continue;
      else this.life.needsHuman(q.id, "interrupted by daemon restart");
    }
  }

  async advance(questId: string): Promise<void> {
    const q = this.store.quest(questId);
    if (!q || q.completed || q.terminated || this.running.has(questId)) return;
    try {
      await this.pipeline.advance(questId);
    } catch (e) {
      this.life.event(questId, "advance_error", e instanceof Error ? e.message : "unknown error");
    }
  }
}
