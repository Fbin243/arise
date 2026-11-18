import type { StepSignal } from "@arise/sdk";
import type { Lifecycle } from "./lifecycle.js";
import type { Pipeline } from "./pipeline.js";
import { QuestControls } from "./recovery/controls.js";
import type { ContinueOpts } from "./recovery/continue.js";
import { PAUSE_KEY, parsePause } from "./recovery/policy.js";
import type { QuestRow, Store } from "./store.js";

export interface DispatcherLimits {
  maxConcurrent: number;
  repoId?: string;
}

export class Dispatcher {
  private readonly queue: string[] = [];
  private readonly running = new Set<string>();
  private readonly guidance = new Map<string, string>();
  private readonly continuing = new Map<string, ContinueOpts>();
  private readonly idleWaiters: (() => void)[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  readonly controls: QuestControls;

  constructor(
    private readonly store: Store,
    private readonly life: Lifecycle,
    private readonly pipeline: Pipeline,
    private readonly limits: DispatcherLimits,
  ) {
    this.controls = new QuestControls({
      store,
      life,
      pipeline,
      busy: (id) => this.running.has(id),
      resume: (id, opts) => this.continueQuest(id, opts),
    });
  }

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

  continueQuest(questId: string, opts: ContinueOpts = {}): void {
    const earlier = this.continuing.get(questId);
    this.continuing.set(questId, { ...earlier, ...opts, reset: [...(earlier?.reset ?? []), ...(opts.reset ?? [])] });
    this.enqueue(questId);
  }

  async signal(questId: string, signal: StepSignal): Promise<void> {
    const out = await this.pipeline.signal(questId, signal);
    if (!out.ok) throw new Error(out.error ?? "signal rejected");
    if (out.rerun) this.enqueue(questId);
  }

  reArise(questId: string, opts: { fromStart?: boolean } = {}): void {
    this.life.resolveHuman(questId);
    this.guidance.delete(questId);
    if (opts.fromStart === true) {
      this.continuing.delete(questId);
      this.enqueue(questId);
      return;
    }
    this.continueQuest(questId, { halted: true });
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
    if (text !== undefined) {
      this.guidance.delete(id);
      return this.pipeline.resume(id, text);
    }
    const opts = this.continuing.get(id);
    if (opts === undefined) return this.pipeline.run(id);
    this.continuing.delete(id);
    return this.pipeline.run(id, "continue", opts);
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
          if ((this.guidance.has(id) || this.continuing.has(id)) && !this.queue.includes(id)) this.queue.push(id);
          this.pump();
          if (!this.running.size && !this.queue.length) this.idleWaiters.splice(0).forEach((f) => f());
        });
    }
  }

  idle(): Promise<void> {
    if (!this.running.size && !this.queue.length) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  private mine(q: QuestRow): boolean {
    return this.limits.repoId === undefined || q.repo_id === this.limits.repoId;
  }

  async recover(): Promise<void> {
    const max = this.pipeline.engineDeps.config.recovery.maxAutoResume;
    for (const q of this.store.quests()) {
      if (!this.mine(q) || q.completed || q.terminated || q.needs_human) continue;
      if (this.store.fact(q.id, PAUSE_KEY) !== undefined) continue;
      if (this.store.fact(q.id, "rerun") === true || q.stage === "queued") {
        this.enqueue(q.id);
        continue;
      }
      const steps = this.store.steps(q.id);
      const running = steps.filter((s) => s.status === "running");
      if (running.length > 0) {
        await this.resumeInterrupted(q, running, max);
        continue;
      }
      const statuses = new Set(steps.map((s) => s.status));
      if (statuses.has("wait")) await this.advance(q.id);
      else if (statuses.has("halted")) continue;
      else this.continueQuest(q.id);
    }
  }

  private async resumeInterrupted(q: QuestRow, running: { step_id: string }[], max: number): Promise<void> {
    const counts = running.map((s) => Number(this.store.fact(q.id, `resume.${s.step_id}`) ?? 0) + 1);
    if (counts.some((n) => n > max)) {
      this.life.needsHuman(q.id, `interrupted by daemon restart (already resumed ${String(max)} times)`);
      return;
    }
    running.forEach((s, i) => this.store.setFact(q.id, `resume.${s.step_id}`, counts[i]));
    const names = running.map((s) => s.step_id).join(", ");
    this.life.event(q.id, "resume", `daemon restarted during ${names}; resuming from there`);
    if (q.session_id !== null) await this.pipeline.engineDeps.ports.runtime.abort(q.session_id).catch(() => undefined);
    this.continueQuest(q.id);
  }

  tick(now: number = Date.now()): string[] {
    const woken: string[] = [];
    const rows = this.store.db.prepare("SELECT quest_id, value FROM quest_facts WHERE key = ?").all(PAUSE_KEY) as {
      quest_id: string;
      value: string;
    }[];
    for (const row of rows) {
      const q = this.store.quest(row.quest_id);
      if (q === undefined || !this.mine(q) || q.completed || q.terminated || q.needs_human) continue;
      const pause = parsePause(JSON.parse(row.value));
      if (pause === undefined || pause.until === null || pause.until > now) continue;
      if (this.running.has(q.id) || this.queue.includes(q.id)) continue;
      woken.push(q.id);
      this.continueQuest(q.id);
    }
    return woken;
  }

  startTimer(intervalMs = 2000): void {
    this.stopTimer();
    this.timer = setInterval(() => {
      this.tick();
    }, intervalMs);
  }

  stopTimer(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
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
