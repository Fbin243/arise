import type { CronThen } from "../registry/schemas/cron.js";
import type { Store } from "../store/index.js";
import type { CronRunRow, CronStateRow } from "../store/cron.js";
import type { RunStatus, RunTrigger } from "../store/schema.js";
import { type Schedule, followUp, nextRun, parseSchedule } from "./schedule.js";

export type { RunStatus, RunTrigger } from "../store/schema.js";

export interface JobSpec {
  key: string;
  id: string;
  scheduleText: string | undefined;
  timezone: string | undefined;
  enabled: boolean;
  concurrency: "skip" | "parallel";
  catchUp: boolean;
  then: CronThen;
  deliver: string[];
  path: string | undefined;
  repoId: string | undefined;
  template: boolean;
}

export interface RunRecord {
  id: string;
  jobKey: string;
  jobId: string;
  trigger: RunTrigger;
  status: RunStatus;
  startedAt: number;
  finishedAt: number | null;
  detail: string;
  events: number;
}

export interface ExecResult {
  detail: string;
  events: number;
}

export interface CronOptions {
  list: () => JobSpec[];
  dispatch: (job: JobSpec, trigger: RunTrigger, runId: string) => void;
  now?: () => number;
  lateMs?: number;
  scheduleNext?: (job: JobSpec, runAt: number) => void;
  cancelNext?: (job: JobSpec) => void;
}

function toRecord(r: CronRunRow): RunRecord {
  return {
    id: r.id,
    jobKey: r.job_key,
    jobId: r.job_id,
    trigger: r.trigger,
    status: r.status,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    detail: r.detail,
    events: r.events,
  };
}

function scheduleOf(job: JobSpec): Schedule | undefined {
  if (job.scheduleText === undefined) return undefined;
  const parsed = parseSchedule(job.scheduleText, job.timezone);
  return parsed.ok ? parsed.schedule : undefined;
}

export class CronService {
  private readonly running = new Map<string, number>();
  private readonly pending = new Set<Promise<unknown>>();
  private readonly waiters = new Map<string, (record: RunRecord) => void>();
  private readonly now: () => number;
  private readonly lateMs: number;

  constructor(
    private readonly store: Store,
    private readonly o: CronOptions,
  ) {
    this.now = o.now ?? (() => Date.now());
    this.lateMs = o.lateMs ?? 60_000;
  }

  jobs(): JobSpec[] {
    return this.o.list();
  }

  arm(job: JobSpec, at: number = this.now()): number | null {
    if (job.scheduleText === undefined) {
      this.clearSchedule(job);
      return null;
    }
    const schedule = scheduleOf(job);
    if (!job.enabled || job.template || schedule === undefined) return null;
    const st = this.state(job.key);
    if (st === undefined || st.schedule !== job.scheduleText) {
      const next = nextRun(schedule, at);
      this.store.cron.saveState(job.key, { schedule: job.scheduleText, next, last: null, done: next === null });
      if (next !== null) this.o.scheduleNext?.(job, next);
      return next;
    }
    if (st.done === 1 || st.next_run_at === null) return null;
    this.o.scheduleNext?.(job, st.next_run_at);
    return st.next_run_at;
  }

  private clearSchedule(job: JobSpec): void {
    this.store.withTx(() => {
      const st = this.state(job.key);
      if (st !== undefined && (st.schedule !== null || st.next_run_at !== null || st.done !== 0)) {
        this.store.cron.saveState(job.key, { schedule: null, next: null, last: st.last_run_at, done: false });
      }
      this.o.cancelNext?.(job);
    });
  }

  armAll(at: number = this.now()): void {
    for (const job of this.jobs()) this.arm(job, at);
  }

  private state(key: string): CronStateRow | undefined {
    return this.store.cron.state(key);
  }

  scriptState(key: string): Record<string, unknown> {
    const raw = this.state(key)?.state;
    try {
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  setScriptState(key: string, state: Record<string, unknown> | null): void {
    this.store.cron.setScriptState(key, state === null ? null : JSON.stringify(state));
  }

  nextRunAt(job: JobSpec): number | null {
    if (!job.enabled || job.template || job.scheduleText === undefined) return null;
    const st = this.state(job.key);
    if (st !== undefined && st.schedule === job.scheduleText) return st.done === 1 ? null : st.next_run_at;
    const s = scheduleOf(job);
    return s === undefined ? null : nextRun(s, this.now());
  }

  lastRun(key: string): RunRecord | undefined {
    const row = this.store.cron.lastRun(key);
    return row === undefined ? undefined : toRecord(row);
  }

  runs(key: string, limit = 50): RunRecord[] {
    return this.store.cron.runs(key, limit).map(toRecord);
  }

  isRunning(key: string): boolean {
    return (this.running.get(key) ?? 0) > 0;
  }

  trigger(job: JobSpec, trigger: RunTrigger): { runId: string; done: Promise<RunRecord> } {
    const id = this.store.id();
    const started = this.now();
    const insert = (status: RunStatus, detail: string): void => {
      this.store.cron.insertRun({
        id,
        jobKey: job.key,
        jobId: job.id,
        trigger,
        status,
        startedAt: started,
        finishedAt: status === "running" ? null : started,
        detail,
      });
    };
    if (job.concurrency === "skip" && this.isRunning(job.key)) {
      insert("skipped", "previous run still running");
      return { runId: id, done: Promise.resolve(this.record(id)) };
    }
    this.running.set(job.key, (this.running.get(job.key) ?? 0) + 1);
    const done = new Promise<RunRecord>((resolve) => {
      this.waiters.set(id, resolve);
    });
    this.pending.add(done);
    void done.finally(() => this.pending.delete(done));
    this.store.withTx(() => {
      insert("running", "");
      this.dispatchRun(job, trigger, id);
    });
    return { runId: id, done };
  }

  private dispatchRun(job: JobSpec, trigger: RunTrigger, id: string): void {
    try {
      this.o.dispatch(job, trigger, id);
    } catch (e) {
      this.settle(id, "fail", e instanceof Error ? e.message : String(e), 0);
    }
  }

  settle(runId: string, status: RunStatus, detail: string, events: number): void {
    const row = this.store.cron.run(runId);
    if (row === undefined || row.status !== "running") return;
    const finished = this.now();
    this.running.set(row.job_key, Math.max(0, (this.running.get(row.job_key) ?? 1) - 1));
    this.store.cron.finishRun(runId, { status, finishedAt: finished, detail: detail.slice(0, 4000), events });
    this.touchLast(row.job_key, finished);
    const waiter = this.waiters.get(runId);
    this.waiters.delete(runId);
    waiter?.(this.record(runId));
  }

  private touchLast(key: string, at: number): void {
    const st = this.state(key);
    if (st !== undefined) this.store.cron.saveState(key, { schedule: st.schedule, next: st.next_run_at, last: at, done: st.done === 1 });
  }

  private record(id: string): RunRecord {
    const row = this.store.cron.run(id);
    if (row === undefined) throw new Error(`cron run not found: ${id}`);
    return toRecord(row);
  }

  tick(at: number = this.now()): string[] {
    const fired: string[] = [];
    for (const job of this.jobs()) {
      if (this.dueScheduled(job, at)) {
        fired.push(job.key);
        this.trigger(job, "scheduled");
      }
    }
    return fired;
  }

  private dueScheduled(job: JobSpec, at: number): boolean {
    const schedule = scheduleOf(job);
    if (!job.enabled || job.template || schedule === undefined || job.scheduleText === undefined) return false;
    const st = this.state(job.key);
    if (st === undefined || st.schedule !== job.scheduleText) {
      this.store.cron.saveState(job.key, { schedule: job.scheduleText, next: nextRun(schedule, at), last: null, done: false });
      return false;
    }
    if (st.done === 1 || st.next_run_at === null || st.next_run_at > at) return false;
    const late = at - st.next_run_at > this.lateMs;
    const next = followUp(schedule, at);
    this.store.cron.saveState(job.key, { schedule: job.scheduleText, next, last: null, done: next === null });
    return !late || job.catchUp;
  }

  async idle(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }

  queueNext(job: JobSpec, at: number = this.now()): void {
    const schedule = scheduleOf(job);
    if (job.scheduleText === undefined || schedule === undefined) return;
    const next = followUp(schedule, at);
    const last = this.state(job.key)?.last_run_at ?? null;
    this.store.cron.saveState(job.key, { schedule: job.scheduleText, next, last, done: next === null });
    if (next !== null) this.o.scheduleNext?.(job, next);
  }

  fire(job: JobSpec, at: number = this.now()): { runId: string; done: Promise<RunRecord> } | undefined {
    if (job.scheduleText === undefined) return undefined;
    const due = this.state(job.key)?.next_run_at ?? null;
    const late = due !== null && at - due > this.lateMs;
    this.queueNext(job, at);
    return late && !job.catchUp ? undefined : this.trigger(job, "scheduled");
  }

  start(): void {
    this.armAll();
  }

  stop(): void {}
}
