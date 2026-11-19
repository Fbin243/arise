import type { CronAction } from "../registry/schemas.js";
import type { PollRegistry, PollSpec } from "../engine/context.js";
import type { Store } from "../store.js";
import { type Schedule, followUp, nextRun, parseDuration, parseSchedule } from "./schedule.js";

export type RunTrigger = "scheduled" | "manual" | "webhook" | "quest";
export type RunStatus = "running" | "success" | "fail" | "skipped" | "silent" | "done";

export interface PollAction {
  kind: "poll";
  probe: string | undefined;
  with: Record<string, unknown>;
}

export interface JobSpec {
  key: string;
  id: string;
  scheduleText: string | undefined;
  timezone: string | undefined;
  enabled: boolean;
  concurrency: "skip" | "parallel";
  catchUp: boolean;
  action: CronAction | PollAction;
  deliver: string[];
  path: string | undefined;
  repoId: string | undefined;
  temp: { questId: string; stepId: string } | undefined;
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

interface RunRow {
  id: string;
  job_key: string;
  job_id: string;
  trigger: RunTrigger;
  status: RunStatus;
  started_at: number;
  finished_at: number | null;
  detail: string;
  events: number;
}

interface StateRow {
  job_key: string;
  schedule: string | null;
  next_run_at: number | null;
  last_run_at: number | null;
  done: number;
  state: string | null;
}

export interface ExecResult {
  detail: string;
  events: number;
}

export interface CronOptions {
  list: () => JobSpec[];
  execute: (job: JobSpec, trigger: RunTrigger) => Promise<ExecResult>;
  now?: () => number;
  lateMs?: number;
  onError?: (job: JobSpec, e: unknown) => void;
}

function toRecord(r: RunRow): RunRecord {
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

export function tempKey(questId: string, stepId: string): string {
  return `quest:${questId}:${stepId}`;
}

export class CronService implements PollRegistry {
  private readonly temps = new Map<string, { job: JobSpec; every: number; next: number }>();
  private readonly running = new Map<string, number>();
  private readonly pending = new Set<Promise<unknown>>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly now: () => number;
  private readonly lateMs: number;

  constructor(
    private readonly store: Store,
    private readonly o: CronOptions,
  ) {
    this.now = o.now ?? Date.now;
    this.lateMs = o.lateMs ?? 60_000;
  }

  ensure(spec: PollSpec): void {
    const key = tempKey(spec.questId, spec.stepId);
    if (this.temps.has(key)) return;
    const every = parseDuration(spec.every) ?? 60_000;
    const job: JobSpec = {
      key,
      id: key,
      scheduleText: `every ${spec.every}`,
      timezone: undefined,
      enabled: true,
      concurrency: "skip",
      catchUp: false,
      action: { kind: "poll", probe: spec.probe, with: spec.with },
      deliver: [],
      path: undefined,
      repoId: undefined,
      temp: { questId: spec.questId, stepId: spec.stepId },
      template: false,
    };
    this.temps.set(key, { job, every, next: this.now() + every });
  }

  drop(questId: string, stepId: string): void {
    this.temps.delete(tempKey(questId, stepId));
  }

  dropQuest(questId: string): void {
    for (const [key, t] of this.temps) if (t.job.temp?.questId === questId) this.temps.delete(key);
  }

  tempJobs(): JobSpec[] {
    return [...this.temps.values()].map((t) => t.job);
  }

  jobs(): JobSpec[] {
    return [...this.o.list(), ...this.tempJobs()];
  }

  private state(key: string): StateRow | undefined {
    return this.store.db.prepare("SELECT * FROM cron_state WHERE job_key = ?").get(key) as StateRow | undefined;
  }

  private saveState(key: string, schedule: string | null, next: number | null, last: number | null, done: boolean): void {
    this.store.db
      .prepare(
        `INSERT INTO cron_state(job_key, schedule, next_run_at, last_run_at, done) VALUES (?,?,?,?,?)
         ON CONFLICT(job_key) DO UPDATE SET schedule = excluded.schedule, next_run_at = excluded.next_run_at,
           last_run_at = COALESCE(excluded.last_run_at, cron_state.last_run_at), done = excluded.done`,
      )
      .run(key, schedule, next, last, Number(done));
  }

  scriptState(key: string): Record<string, unknown> {
    const raw = this.state(key)?.state;
    if (raw === null || raw === undefined) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  setScriptState(key: string, state: Record<string, unknown> | null): void {
    this.store.db
      .prepare("INSERT INTO cron_state(job_key, state) VALUES (?,?) ON CONFLICT(job_key) DO UPDATE SET state = excluded.state")
      .run(key, state === null ? null : JSON.stringify(state));
  }

  nextRunAt(job: JobSpec): number | null {
    const temp = this.temps.get(job.key);
    if (temp !== undefined) return temp.next;
    if (!job.enabled || job.template || job.scheduleText === undefined) return null;
    const st = this.state(job.key);
    if (st === undefined || st.schedule !== job.scheduleText) return this.projected(job);
    return st.done === 1 ? null : st.next_run_at;
  }

  private projected(job: JobSpec): number | null {
    const s = scheduleOf(job);
    return s === undefined ? null : nextRun(s, this.now());
  }

  lastRun(key: string): RunRecord | undefined {
    const row = this.store.db
      .prepare("SELECT * FROM cron_runs WHERE job_key = ? AND status != 'skipped' ORDER BY started_at DESC, rowid DESC LIMIT 1")
      .get(key) as RunRow | undefined;
    return row === undefined ? undefined : toRecord(row);
  }

  runs(key: string, limit = 50): RunRecord[] {
    const rows = this.store.db
      .prepare("SELECT * FROM cron_runs WHERE job_key = ? ORDER BY started_at DESC, rowid DESC LIMIT ?")
      .all(key, limit) as RunRow[];
    return rows.map(toRecord);
  }

  isRunning(key: string): boolean {
    return (this.running.get(key) ?? 0) > 0;
  }

  trigger(job: JobSpec, trigger: RunTrigger): { runId: string; done: Promise<RunRecord> } {
    const id = this.store.id();
    const started = this.now();
    const insert = (status: RunStatus, detail: string): void => {
      this.store.db
        .prepare("INSERT INTO cron_runs(id, job_key, job_id, trigger, status, started_at, finished_at, detail) VALUES (?,?,?,?,?,?,?,?)")
        .run(id, job.key, job.id, trigger, status, started, status === "running" ? null : started, detail);
    };
    if (job.concurrency === "skip" && this.isRunning(job.key)) {
      insert("skipped", "previous run still running");
      return { runId: id, done: Promise.resolve(this.record(id)) };
    }
    insert("running", "");
    this.running.set(job.key, (this.running.get(job.key) ?? 0) + 1);
    const done = this.finish(job, trigger, id);
    this.pending.add(done);
    void done.finally(() => this.pending.delete(done));
    return { runId: id, done };
  }

  private async finish(job: JobSpec, trigger: RunTrigger, id: string): Promise<RunRecord> {
    let status: RunStatus = "success";
    let detail = "";
    let events = 0;
    try {
      const r = await this.o.execute(job, trigger);
      detail = r.detail;
      events = r.events;
    } catch (e) {
      status = "fail";
      detail = e instanceof Error ? e.message : String(e);
      this.o.onError?.(job, e);
    }
    this.running.set(job.key, Math.max(0, (this.running.get(job.key) ?? 1) - 1));
    const finished = this.now();
    this.store.db
      .prepare("UPDATE cron_runs SET status = ?, finished_at = ?, detail = ?, events = ? WHERE id = ?")
      .run(status, finished, detail.slice(0, 4000), events, id);
    if (!job.temp) this.touchLast(job.key, finished);
    return this.record(id);
  }

  private touchLast(key: string, at: number): void {
    const st = this.state(key);
    if (st !== undefined) this.saveState(key, st.schedule, st.next_run_at, at, st.done === 1);
  }

  private record(id: string): RunRecord {
    return toRecord(this.store.db.prepare("SELECT * FROM cron_runs WHERE id = ?").get(id) as RunRow);
  }

  tick(at: number = this.now()): string[] {
    const fired: string[] = [];
    for (const job of this.jobs()) {
      if (this.due(job, at)) {
        fired.push(job.key);
        this.trigger(job, job.temp ? "quest" : "scheduled");
      }
    }
    return fired;
  }

  private due(job: JobSpec, at: number): boolean {
    const temp = this.temps.get(job.key);
    if (temp !== undefined) {
      if (temp.next > at) return false;
      temp.next = at + temp.every;
      return true;
    }
    return this.dueScheduled(job, at);
  }

  private dueScheduled(job: JobSpec, at: number): boolean {
    const schedule = scheduleOf(job);
    if (!job.enabled || job.template || schedule === undefined || job.scheduleText === undefined) return false;
    const st = this.state(job.key);
    if (st === undefined || st.schedule !== job.scheduleText) {
      this.saveState(job.key, job.scheduleText, nextRun(schedule, at), null, false);
      return false;
    }
    if (st.done === 1 || st.next_run_at === null || st.next_run_at > at) return false;
    const late = at - st.next_run_at > this.lateMs;
    const next = followUp(schedule, at);
    this.saveState(job.key, job.scheduleText, next, null, next === null);
    return !late || job.catchUp;
  }

  async idle(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }

  start(intervalMs = 15_000): void {
    this.stop();
    this.timer = setInterval(() => {
      this.tick();
    }, intervalMs);
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }
}
