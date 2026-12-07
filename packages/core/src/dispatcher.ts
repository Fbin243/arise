import type { StepSignal } from "@arise/sdk/plugin";
import { ignoreFailure } from "@arise/sdk/ports";
import { plainCtx } from "./fsm/apply.js";
import type { Lifecycle } from "./lifecycle.js";
import type { QuestExecutor } from "./quest-executor.js";
import { QuestControls } from "./recovery/controls.js";
import type { ContinueOpts } from "./recovery/continue.js";
import { parsePause } from "./recovery/policy.js";
import { abortSession, runtimeScope } from "./runtime/sessions.js";
import { RunningLedger } from "./exec/running-ledger.js";
import type { QuestExtra } from "./lifecycle.js";
import type { Store } from "./store/index.js";
import type { QuestRow } from "./store/quests.js";
import { QUEST_SCOPE } from "./store/reserved-keys.js";
import { recordOf } from "./script/protocol.js";
import { type Hold, enterQuest, keepHolds, leave, leaveQuest } from "./exec/holds.js";
import { pendingConversations } from "./exec/agent-continuation.js";

export interface DispatcherLimits {
  maxConcurrent: number;
  repoId?: string | null;
  ledger?: RunningLedger;
}

export class Dispatcher {
  private readonly queue: string[] = [];
  private readonly running = new Set<string>();
  private readonly holds = new Map<string, { hold: Hold; stopKeeping: () => void }>();
  private readonly idleWaiters: (() => void)[] = [];
  private readonly quietWaiters: (() => void)[] = [];
  private paused = false;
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
    const earlier = this.continuingOf(questId);
    this.setContinuing(questId, { ...earlier, ...opts, reset: [...(earlier?.reset ?? []), ...(opts.reset ?? [])] });
    this.enqueue(questId);
  }

  async signal(questId: string, signal: StepSignal): Promise<void> {
    const out = await this.pipeline.signal(questId, signal);
    if (!out.ok) throw new Error(out.error ?? "signal rejected");
    if (out.rerun) this.enqueue(questId);
  }

  reArise(questId: string, opts: { fromStart?: boolean } = {}): void {
    this.life.resolveHuman(questId);
    this.setGuidance(questId, undefined);
    if (opts.fromStart === true) {
      this.setContinuing(questId, undefined);
      this.enqueue(questId);
      return;
    }
    this.continueQuest(questId, { halted: true });
  }

  resume(questId: string, text: string): void {
    const q = this.store.quests.must(questId);
    if (q.terminated || q.completed) throw new Error("quest is already finished");
    if (!q.needs_human && this.guidanceOf(questId) === undefined) throw new Error("quest is not blocked");
    const earlier = this.guidanceOf(questId);
    this.setGuidance(questId, earlier === undefined ? text : `${earlier}\n${text}`);
    this.enqueue(questId);
  }

  private start(id: string): Promise<void> {
    const text = this.guidanceOf(id);
    if (text !== undefined) {
      this.setGuidance(id, undefined);
      return this.pipeline.resume(id, text);
    }
    const opts = this.continuingOf(id);
    if (opts === undefined) return this.pipeline.run(id);
    this.setContinuing(id, undefined);
    return this.pipeline.run(id, "continue", opts);
  }

  private guidanceOf(id: string): string | undefined {
    const value = this.store.stepState.mark(id, QUEST_SCOPE, "guidance");
    return typeof value === "string" ? value : undefined;
  }

  private setGuidance(id: string, text: string | undefined): void {
    this.store.stepState.setMark(id, QUEST_SCOPE, "guidance", text ?? null);
  }

  private continuingOf(id: string): ContinueOpts | undefined {
    const value = this.store.stepState.mark(id, QUEST_SCOPE, "continuing");
    if (typeof value !== "object" || value === null) return undefined;
    const raw = recordOf(value);
    const reset = raw["reset"];
    const goto = raw["goto"];
    const text = raw["text"];
    return {
      ...(raw["halted"] === true ? { halted: true } : {}),
      ...(Array.isArray(reset) ? { reset: reset.filter((x): x is string => typeof x === "string") } : {}),
      ...(typeof goto === "string" ? { goto } : {}),
      ...(typeof text === "string" ? { text } : {}),
    };
  }

  private setContinuing(id: string, opts: ContinueOpts | undefined): void {
    this.store.stepState.setMark(id, QUEST_SCOPE, "continuing", opts ?? null);
  }

  private nextStartable(): string | undefined {
    const limits = this.pipeline.engineDeps.config.limits;
    const at = this.queue.findIndex(
      (id) => !pendingConversations(this.store, id) && this.ledger.blockedBy(this.store, limits, id) === undefined,
    );
    const [next] = at < 0 ? [] : this.queue.splice(at, 1);
    return next;
  }

  suspendStarts(): void {
    this.paused = true;
  }

  resumeStarts(): void {
    this.paused = false;
    this.pump();
  }

  activity(): { running: number; queued: number } {
    return { running: this.running.size, queued: this.queue.length };
  }

  quiet(): Promise<void> {
    if (!this.running.size) return Promise.resolve();
    return new Promise((r) => this.quietWaiters.push(r));
  }

  private pump(): void {
    if (this.paused) return;
    while (this.running.size < this.limits.maxConcurrent) {
      const id = this.nextStartable();
      if (id === undefined) return;
      const hold = enterQuest(this.store, this.pipeline.engineDeps.config, id, Date.now());
      if (hold === undefined) {
        this.queue.push(id);
        return;
      }
      const stopKeeping = keepHolds(this.store, hold);
      this.holds.set(id, { hold, stopKeeping });
      this.running.add(id);
      this.ledger.add(id);
      void ignoreFailure(this.start(id), (message) => {
        this.life.event(id, "error", message);
      }).finally(() => {
        this.running.delete(id);
        this.drop(id);
        if ((this.guidanceOf(id) !== undefined || this.continuingOf(id) !== undefined) && !this.queue.includes(id)) this.queue.push(id);
        this.ledger.remove(id);
        this.pump();
        if (!this.running.size) this.quietWaiters.splice(0).forEach((f) => f());
        if (!this.running.size && !this.queue.length) this.idleWaiters.splice(0).forEach((f) => f());
      });
    }
  }

  idle(): Promise<void> {
    if (!this.running.size && !this.queue.length) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  busy(questId: string): boolean {
    return this.running.has(questId);
  }

  private mine(q: QuestRow): boolean {
    return this.limits.repoId === undefined || q.repo_id === this.limits.repoId;
  }

  private drop(id: string): void {
    const held = this.holds.get(id);
    this.holds.delete(id);
    if (held === undefined) return;
    held.stopKeeping();
    leave(this.store, held.hold);
  }

  private releaseHolds(): void {
    for (const q of this.store.quests.all()) {
      if (!this.mine(q) || this.holds.has(q.id)) continue;
      leaveQuest(this.store, q.id);
      this.store.semaphores.releaseHolderPrefix(`${q.id}:`);
    }
  }

  async recover(): Promise<void> {
    this.releaseHolds();
    const max = this.pipeline.engineDeps.config.recovery.maxAutoResume;
    for (const q of this.store.quests.all()) {
      if (this.recoverable(q) && !this.terminateIfPipelineGone(q.id)) await this.recoverOne(q, max);
    }
  }

  terminateIfPipelineGone(questId: string): boolean {
    if (this.pipeline.hasPipeline(questId)) return false;
    const { pipeline } = this.store.quests.must(questId);
    this.life.terminate(questId, `pipeline "${pipeline}" no longer exists`);
    return true;
  }

  private recoverable(q: QuestRow): boolean {
    if (!this.mine(q) || q.completed || q.terminated || q.needs_human) return false;
    return this.store.stepState.pause(q.id) === undefined;
  }

  private async recoverOne(q: QuestRow, max: number): Promise<void> {
    if (this.store.stepState.rerun(q.id) || q.stage === "queued") {
      this.enqueue(q.id);
      return;
    }
    const states = this.life.machine.states(q.id);
    const running = [...states].filter(([, state]) => state === "running").map(([stepId]) => stepId);
    if (running.length > 0) {
      await this.resumeInterrupted(q, running, max);
      return;
    }
    const present = new Set(states.values());
    if (present.has("waiting")) await this.advance(q.id);
    else if (!present.has("needs_human")) this.continueQuest(q.id);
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
      await ignoreFailure(abortSession(runtimeScope(this.pipeline.engineDeps), q.session_id), (message) => {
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
