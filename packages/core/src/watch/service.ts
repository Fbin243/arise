import type { Store } from "../store/index.js";
import type { WatchRepo } from "../store/watches.js";
import { type WatchHealth, backoffFactor, evaluateHealth } from "./health.js";
import { type NewWatchInstance, type WatchInstance, type WatchRun, type WatchRunStatus, backgroundKey } from "./records.js";

export interface WatchOutcome {
  detail: string;
  events: number;
  state: Record<string, unknown> | null | undefined;
  done: boolean;
  silent: boolean;
}

export interface BackgroundSpec {
  watcherId: string;
  params: Record<string, string>;
  everyMs: number;
}

export interface WatchOptions {
  execute: (instance: WatchInstance) => Promise<WatchOutcome>;
  active: (instance: WatchInstance) => boolean;
  now?: () => number;
  maxFailures?: number;
  onError?: (instance: WatchInstance, e: unknown) => void;
  scheduleNext?: (instance: WatchInstance, runAt: number) => void;
}

export interface HealthChange {
  instance: WatchInstance;
  health: WatchHealth;
  change: "unhealthy" | "recovered";
}

export interface ReconcileSummary {
  created: number;
  removed: number;
  revived: number;
}

const DEFAULT_MAX_FAILURES = 5;
const STALE_MS = 7 * 24 * 3_600_000;

export class WatchService {
  readonly records: WatchRepo;
  private readonly running = new Set<string>();
  private readonly pending = new Set<Promise<unknown>>();
  private readonly now: () => number;
  private readonly maxFailures: number;

  constructor(
    private readonly store: Store,
    private readonly o: WatchOptions,
  ) {
    this.records = store.watches;
    this.now = o.now ?? (() => Date.now());
    this.maxFailures = o.maxFailures ?? DEFAULT_MAX_FAILURES;
  }

  add(input: NewWatchInstance): { instance: WatchInstance; created: boolean } {
    const at = this.now();
    if (input.key !== undefined) {
      const have = this.records.byKey(input.key);
      if (have !== undefined) {
        if (have.status !== "active") this.records.reactivate(have.id, at, input.expiresAt ?? have.expiresAt);
        if (input.expiresAt !== undefined) this.records.extend(have.id, input.expiresAt, at);
        this.records.setCadence(have.id, input.everyMs, at);
        const kept = this.records.must(have.id);
        this.arm(kept);
        return { instance: kept, created: false };
      }
    }
    const same = this.records
      .list({ status: "active", watcherId: input.watcherId })
      .find(
        (i) =>
          i.origin !== "background" &&
          i.questId === (input.questId ?? null) &&
          i.sessionId === (input.sessionId ?? null) &&
          JSON.stringify(i.params) === JSON.stringify(input.params),
      );
    if (same !== undefined) {
      if (input.expiresAt !== undefined) this.records.extend(same.id, input.expiresAt, at);
      this.records.setCadence(same.id, input.everyMs, at);
      const inst = this.records.must(same.id);
      this.arm(inst);
      return { instance: inst, created: false };
    }
    const created = this.records.create(input, at);
    this.arm(created);
    return { instance: created, created: true };
  }

  private arm(inst: WatchInstance): void {
    if (inst.status !== "active") return;
    this.o.scheduleNext?.(inst, this.now());
  }

  stop(id: string, reason = "stopped"): boolean {
    return this.records.setStatus(id, "stopped", reason, this.now());
  }

  remove(id: string): void {
    const found = this.records.get(id);
    if (found === undefined) return;
    if (found.origin === "background") this.stop(id, "stopped by user");
    else this.records.remove(id);
  }

  resume(id: string, expiresAt: number | null): WatchInstance {
    const found = this.records.must(id);
    if (found.status === "active") return found;
    this.records.reactivate(id, this.now(), found.origin === "background" ? null : expiresAt);
    const inst = this.records.must(id);
    this.arm(inst);
    return inst;
  }

  stopQuest(questId: string, reason: string): number {
    let n = 0;
    for (const i of this.records.list({ status: "active", questId })) if (this.stop(i.id, reason)) n++;
    return n;
  }

  reconcile(specs: BackgroundSpec[], prune = true): ReconcileSummary {
    const at = this.now();
    const out: ReconcileSummary = { created: 0, removed: 0, revived: 0 };
    const wanted = new Map<string, BackgroundSpec>();
    for (const s of specs) wanted.set(backgroundKey(s.watcherId, s.params), s);
    for (const [key, s] of wanted) {
      const have = this.records.byKey(key);
      if (have === undefined) {
        const created = this.records.create(
          { key, watcherId: s.watcherId, params: s.params, origin: "background", everyMs: s.everyMs },
          at,
        );
        this.arm(created);
        out.created++;
        continue;
      }
      if (have.everyMs !== s.everyMs) this.records.setCadence(have.id, s.everyMs, at);
      if (have.status === "failed") {
        this.records.reactivate(have.id, at, null);
        this.arm(this.records.must(have.id));
        out.revived++;
      }
    }
    for (const i of prune ? this.records.list() : []) {
      if (i.origin === "background" && i.key !== null && !wanted.has(i.key)) {
        this.records.remove(i.id);
        out.removed++;
      }
    }
    return out;
  }

  private endReason(i: WatchInstance, at: number): { status: "expired" | "stopped"; reason: string } | undefined {
    if (i.expiresAt !== null && at >= i.expiresAt) return { status: "expired", reason: "ttl elapsed" };
    if (i.questId === null) return undefined;
    const q = this.store.quests.get(i.questId);
    if (q === undefined || q.completed === 1 || q.terminated === 1) return { status: "stopped", reason: "quest ended" };
    return undefined;
  }

  private settle(i: WatchInstance, at: number): boolean {
    const end = this.endReason(i, at);
    if (end === undefined) return false;
    this.records.setStatus(i.id, end.status, end.reason, at);
    return true;
  }

  isRunning(id: string): boolean {
    return this.running.has(id);
  }

  trigger(instance: WatchInstance): { runId: string; done: Promise<WatchRun> } {
    const at = this.now();
    const runId = this.records.addRun(instance, at);
    this.records.begin(instance.id, at);
    this.running.add(instance.id);
    const done = this.finish(instance, runId);
    this.pending.add(done);
    void done.finally(() => this.pending.delete(done));
    return { runId, done };
  }

  private async finish(instance: WatchInstance, runId: string): Promise<WatchRun> {
    let status: WatchRunStatus = "success";
    let detail = "";
    let events = 0;
    try {
      const r = await this.o.execute(instance);
      detail = r.detail;
      events = r.events;
      if (r.silent) status = "silent";
      this.records.success(instance.id, r.state, this.now());
      if (r.done) {
        status = "done";
        this.records.setStatus(instance.id, "stopped", "done", this.now());
      }
    } catch (e) {
      status = "fail";
      detail = e instanceof Error ? e.message : String(e);
      this.o.onError?.(instance, e);
      const failures = this.records.failure(instance.id, detail, this.now());
      if (failures >= this.maxFailures && instance.origin !== "background")
        this.records.setStatus(instance.id, "failed", `${failures} consecutive failures`, this.now());
    }
    this.running.delete(instance.id);
    this.records.finishRun(runId, { status, detail, events, at: this.now() });
    this.records.prune(instance.id);
    const current = this.records.get(instance.id);
    if (current?.status === "active") {
      const every = current.origin === "background" ? current.everyMs * backoffFactor(current.failures) : current.everyMs;
      this.o.scheduleNext?.(current, this.now() + every);
    }
    const run = this.records.runs(instance.id, 1)[0];
    if (run === undefined) throw new Error("run record missing");
    return run;
  }

  private due(i: WatchInstance, at: number): boolean {
    const every = i.origin === "background" ? i.everyMs * backoffFactor(i.failures) : i.everyMs;
    return i.lastRunAt === null || at - i.lastRunAt >= every;
  }

  claim(id: string, at: number = this.now()): WatchInstance | undefined {
    const inst = this.records.get(id);
    if (inst === undefined || inst.status !== "active" || this.settle(inst, at) || this.running.has(id)) return undefined;
    if (this.o.active(inst)) return inst;
    this.o.scheduleNext?.(inst, at + inst.everyMs);
    return undefined;
  }

  isActive(i: WatchInstance): boolean {
    return this.o.active(i);
  }

  health(i: WatchInstance, at: number = this.now(), staleFactor = 3): WatchHealth {
    return evaluateHealth(i, { lastOkAt: this.records.lastOkAt(i.id), at, staleFactor, runnable: this.o.active(i) });
  }

  checkHealth(staleFactor: number, at: number = this.now()): HealthChange[] {
    const changes: HealthChange[] = [];
    for (const i of this.records.list()) {
      if (i.origin === "background" && i.status === "failed" && at - i.updatedAt >= i.everyMs * backoffFactor(i.failures)) {
        this.records.reactivate(i.id, at, null);
        continue;
      }
      const health = this.health(i, at, staleFactor);
      if (health.unhealthy && i.unhealthyAt === null) {
        this.records.setUnhealthy(i.id, at);
        changes.push({ instance: i, health, change: "unhealthy" });
      } else if (!health.unhealthy && i.unhealthyAt !== null) {
        this.records.setUnhealthy(i.id, null);
        if (health.state === "ok") changes.push({ instance: i, health, change: "recovered" });
      }
    }
    return changes;
  }

  tick(at: number = this.now()): string[] {
    const fired: string[] = [];
    for (const i of this.records.list({ status: "active" })) {
      if (this.settle(i, at)) continue;
      if (this.running.has(i.id) || !this.o.active(i) || !this.due(i, at)) continue;
      fired.push(i.id);
      if (this.o.scheduleNext !== undefined) this.o.scheduleNext(i, at);
      else this.trigger(i);
    }
    return fired;
  }

  async idle(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }

  start(): void {
    this.records.purgeStale(this.now() - STALE_MS);
  }

  stopTimer(): void {}
}
