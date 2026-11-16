import { expandAnswers, parseQuestions } from "./plan-protocol.js";
import type { Lifecycle } from "./lifecycle.js";
import type { Pipeline } from "./pipeline.js";
import type { Ports } from "./ports.js";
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
    private readonly ports: Ports,
    private readonly limits: { maxConcurrent: number; maxRevisions: number },
  ) {}

  quest(repoId: string, prompt: string, planMode?: "grill" | "direct" | "auto"): string {
    const id = this.life.createQuest(repoId, prompt);
    if (planMode !== undefined) this.life.setPlanMode(id, planMode);
    this.enqueue(id);
    return id;
  }

  enqueue(questId: string): void {
    if (this.running.has(questId) || this.queue.includes(questId)) return;
    this.queue.push(questId);
    this.pump();
  }

  answer(questId: string, text: string): void {
    const q = this.store.mustQuest(questId);
    if (q.plan_state !== "asking") throw new Error("quest is not waiting for answers");
    const expanded = expandAnswers(parseQuestions(q.pending_questions ?? ""), text);
    this.life.resumePlan(questId, "answered", `Answers from the user:\n${expanded}\n\nContinue with Form 1 or Form 2.`, expanded);
    this.enqueue(questId);
  }

  feedback(questId: string, text: string): void {
    const q = this.store.mustQuest(questId);
    if (q.plan_state !== "approval") throw new Error("quest is not waiting for plan approval");
    if (q.revision_rounds >= this.limits.maxRevisions) throw new Error("revision limit reached; approve or reject the plan");
    this.life.resumePlan(
      questId,
      "revising",
      `The user asks for changes to the plan:\n${text}\n\nReply with a revised plan in Form 2 or ask Form 1 questions.`,
      text,
    );
    this.enqueue(questId);
  }

  approvePlan(questId: string): void {
    const q = this.store.mustQuest(questId);
    if (q.plan_state !== "approval") throw new Error("quest is not waiting for plan approval");
    this.life.resumePlan(questId, "approved", null, "plan approved");
    this.enqueue(questId);
  }

  reArise(questId: string): void {
    this.life.resolveHuman(questId);
    this.guidance.delete(questId);
    this.enqueue(questId);
  }

  resume(questId: string, text: string): void {
    const q = this.store.mustQuest(questId);
    if (q.terminated || q.merged) throw new Error("quest is already finished");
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
      if (q.merged || q.terminated || q.needs_human) continue;
      if (q.plan_state === "asking" || q.plan_state === "approval") continue;
      if (q.plan_state === "answered" || q.plan_state === "revising" || q.plan_state === "approved") {
        if (!this.store.pr(q.id)) {
          this.enqueue(q.id);
          continue;
        }
      }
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
