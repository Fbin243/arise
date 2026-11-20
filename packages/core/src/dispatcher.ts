import type { StepSignal } from "@arise/sdk/plugin";
import { ignoreFailure } from "@arise/sdk/ports";
import { plainCtx } from "./fsm/apply.js";
import type { Lifecycle } from "./lifecycle.js";
import type { QuestExecutor } from "./quest-executor.js";
import { QuestControls } from "./recovery/controls.js";
import type { ContinueOpts } from "./recovery/continue.js";
import { parsePause } from "./recovery/policy.js";
import { RunningLedger } from "./engine/running-ledger.js";
import type { QuestExtra } from "./lifecycle.js";
import type { Store } from "./store/index.js";
import type { QuestRow } from "./store/quests.js";

export interface DispatcherLimits {
  maxConcurrent: number;
  repoId?: string | null;
  ledger?: RunningLedger;
}

export class Dispatcher {
  private readonly queue: string[] = [];
  private readonly running = new Set<string>();
  private readonly guidance = new Map<string, string>();
  private readonly continuing = new Map<string, ContinueOpts>();
  private readonly idleWaiters: (() => void)[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly ledger: RunningLedger;
  readonly controls: QuestControls;

  constructor(
    private readonly store: Store,
    private readonly life: Lifecycle,
    private readonly pipeline: QuestExecutor,
    private readonly limits: DispatcherLimits,
  ) {
    this.ledger = limits.ledger ?? new RunningLedger();
    this.ledger.onRelease(() => this.pump());
    this.controls = new QuestControls({
      store,
      life,
      pipeline,
      busy: (id) => this.running.has(id),
      resume: (id, opts) => this.continueQuest(id, opts),
    });
  }

  quest(repoId: string | null, prompt: string, pipelineId: string, extra: QuestExtra = {}): string {
    const id = this.life.createQuest(repoId, prompt, pipelineId, extra);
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
    const q = this.store.quests.must(questId);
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

  private nextStartable(): string | undefined {
    const limits = this.pipeline.engineDeps.config.limits;
    const at = this.queue.findIndex((id) => this.ledger.blockedBy(this.store, limits, id) === undefined);
    const [next] = at < 0 ? [] : this.queue.splice(at, 1);
    return next;
  }

  private pump(): void {
    while (this.running.size < this.limits.maxConcurrent) {
      const id = this.nextStartable();
      if (id === undefined) return;
      this.running.add(id);
      this.ledger.add(id);
      void ignoreFailure(this.start(id), (message) => {
        this.life.event(id, "error", message);
      }).finally(() => {
        this.running.delete(id);
        if ((this.guidance.has(id) || this.continuing.has(id)) && !this.queue.includes(id)) this.queue.push(id);
        this.ledger.remove(id);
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
    for (const q of this.store.quests.all()) {
      if (!this.mine(q) || q.completed || q.terminated || q.needs_human) continue;
      if (this.store.stepState.pause(q.id) !== undefined) continue;
      if (this.store.stepState.rerun(q.id) || q.stage === "queued") {
        this.enqueue(q.id);
        continue;
      }
      const states = this.life.machine.states(q.id);
      const running = [...states].filter(([, state]) => state === "running").map(([stepId]) => stepId);
      if (running.length > 0) {
        await this.resumeInterrupted(q, running, max);
        continue;
      }
      const present = new Set(states.values());
      if (present.has("waiting")) await this.advance(q.id);
      else if (present.has("needs_human")) continue;
      else this.continueQuest(q.id);
    }
  }

  private async resumeInterrupted(q: QuestRow, running: string[], max: number): Promise<void> {
    const counts = running.map((stepId) => this.store.stepState.counter(q.id, stepId, "resume") + 1);
    if (counts.some((n) => n > max)) {
      this.life.needsHuman(q.id, `interrupted by daemon restart (already resumed ${String(max)} times)`);
      return;
    }
    for (const [i, stepId] of running.entries()) {
      const ctx = { ...plainCtx(stepId), resume: { count: (counts[i] ?? 1) - 1 } };
      this.life.machine.step(q.id, stepId, { type: "interrupted" }, ctx);
    }
    const names = running.join(", ");
    this.life.event(q.id, "resume", `daemon restarted during ${names}; resuming from there`);
    if (q.session_id !== null)
      await ignoreFailure(this.pipeline.engineDeps.ports.runtime.abort(q.session_id), (message) => {
        this.life.event(q.id, "runtime.abort", message);
      });
    this.continueQuest(q.id);
  }

  tick(now: number = Date.now()): string[] {
    const woken: string[] = [];
    for (const row of this.store.stepState.pausedQuests()) {
      const q = this.store.quests.get(row.questId);
      if (q === undefined || !this.mine(q) || q.completed || q.terminated || q.needs_human) continue;
      const pause = parsePause(row.pause);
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
    const q = this.store.quests.get(questId);
    if (!q || q.completed || q.terminated || this.running.has(questId)) return;
    try {
      await this.pipeline.advance(questId);
    } catch (e) {
      this.life.event(questId, "advance_error", e instanceof Error ? e.message : "unknown error");
    }
  }
}
