import type { Store } from "../store.js";

export type WatchOrigin = "background" | "agent" | "user";
export type WatchStatus = "active" | "stopped" | "expired" | "failed";
export type WatchRunStatus = "running" | "success" | "silent" | "done" | "fail";

export const WATCH_ORIGINS: readonly WatchOrigin[] = ["background", "agent", "user"];

export interface WatchInstance {
  id: string;
  key: string | null;
  watcherId: string;
  params: Record<string, string>;
  origin: WatchOrigin;
  questId: string | null;
  sessionId: string | null;
  deliver: string[] | null;
  everyMs: number;
  expiresAt: number | null;
  state: Record<string, unknown>;
  status: WatchStatus;
  stopReason: string | null;
  lastRunAt: number | null;
  lastError: string | null;
  runs: number;
  failures: number;
  unhealthyAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface WatchRun {
  id: string;
  instanceId: string;
  status: WatchRunStatus;
  startedAt: number;
  finishedAt: number | null;
  detail: string;
  events: number;
}

export interface NewWatchInstance {
  key?: string;
  watcherId: string;
  params: Record<string, string>;
  origin: WatchOrigin;
  questId?: string;
  sessionId?: string;
  deliver?: string[];
  everyMs: number;
  expiresAt?: number;
}

interface InstanceRow {
  id: string;
  key: string | null;
  watcher_id: string;
  params: string;
  origin: WatchOrigin;
  quest_id: string | null;
  session_id: string | null;
  deliver: string | null;
  every_ms: number;
  expires_at: number | null;
  state: string;
  status: WatchStatus;
  stop_reason: string | null;
  last_run_at: number | null;
  last_error: string | null;
  runs: number;
  failures: number;
  unhealthy_at: number | null;
  created_at: number;
  updated_at: number;
}

interface RunRow {
  id: string;
  job_key: string;
  status: WatchRunStatus;
  started_at: number;
  finished_at: number | null;
  detail: string;
  events: number;
}

const KEEP_RUNS = 100;
const WATCH_KEY_PREFIX = "watch:";

function runKey(instanceId: string): string {
  return `${WATCH_KEY_PREFIX}${instanceId}`;
}

function record(text: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function strings(text: string | null): string[] | null {
  if (text === null) return null;
  try {
    const v: unknown = JSON.parse(text);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null;
  } catch {
    return null;
  }
}

function stringMap(text: string): Record<string, string> {
  return Object.fromEntries(Object.entries(record(text)).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
}

function toInstance(r: InstanceRow): WatchInstance {
  return {
    id: r.id,
    key: r.key,
    watcherId: r.watcher_id,
    params: stringMap(r.params),
    origin: r.origin,
    questId: r.quest_id,
    sessionId: r.session_id,
    deliver: strings(r.deliver),
    everyMs: r.every_ms,
    expiresAt: r.expires_at,
    state: record(r.state),
    status: r.status,
    stopReason: r.stop_reason,
    lastRunAt: r.last_run_at,
    lastError: r.last_error,
    runs: r.runs,
    failures: r.failures,
    unhealthyAt: r.unhealthy_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function toRun(r: RunRow): WatchRun {
  return {
    id: r.id,
    instanceId: r.job_key.slice(WATCH_KEY_PREFIX.length),
    status: r.status,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    detail: r.detail,
    events: r.events,
  };
}

export function stableParams(params: Record<string, string>): string {
  return JSON.stringify(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)));
}

export function backgroundKey(watcherId: string, params: Record<string, string>): string {
  return `bg:${watcherId}:${stableParams(params)}`;
}

export class WatchStore {
  constructor(private readonly store: Store) {}

  create(input: NewWatchInstance, at: number): WatchInstance {
    const id = this.store.id();
    this.store.db
      .prepare(
        `INSERT INTO watch_instances(id, key, watcher_id, params, origin, quest_id, session_id, deliver, every_ms, expires_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        input.key ?? null,
        input.watcherId,
        JSON.stringify(input.params),
        input.origin,
        input.questId ?? null,
        input.sessionId ?? null,
        input.deliver === undefined ? null : JSON.stringify(input.deliver),
        input.everyMs,
        input.expiresAt ?? null,
        at,
        at,
      );
    return this.must(id);
  }

  get(id: string): WatchInstance | undefined {
    const row = this.store.db.prepare("SELECT * FROM watch_instances WHERE id = ?").get(id) as InstanceRow | undefined;
    return row === undefined ? undefined : toInstance(row);
  }

  must(id: string): WatchInstance {
    const found = this.get(id);
    if (found === undefined) throw new Error(`unknown watch ${id}`);
    return found;
  }

  find(prefix: string): WatchInstance | undefined {
    const exact = this.get(prefix);
    if (exact !== undefined) return exact;
    const rows = this.store.db.prepare("SELECT * FROM watch_instances WHERE id LIKE ?").all(`${prefix}%`) as InstanceRow[];
    const only = rows.length === 1 ? rows[0] : undefined;
    return only === undefined ? undefined : toInstance(only);
  }

  byKey(key: string): WatchInstance | undefined {
    const row = this.store.db.prepare("SELECT * FROM watch_instances WHERE key = ?").get(key) as InstanceRow | undefined;
    return row === undefined ? undefined : toInstance(row);
  }

  list(filter: { status?: WatchStatus; questId?: string; watcherId?: string } = {}): WatchInstance[] {
    const rows = this.store.db.prepare("SELECT * FROM watch_instances ORDER BY created_at DESC, rowid DESC").all() as InstanceRow[];
    return rows
      .map(toInstance)
      .filter(
        (i) =>
          (filter.status === undefined || i.status === filter.status) &&
          (filter.questId === undefined || i.questId === filter.questId) &&
          (filter.watcherId === undefined || i.watcherId === filter.watcherId),
      );
  }

  setStatus(id: string, status: WatchStatus, reason: string | null, at: number): boolean {
    const r = this.store.db
      .prepare("UPDATE watch_instances SET status = ?, stop_reason = ?, updated_at = ? WHERE id = ? AND status = 'active'")
      .run(status, reason, at, id);
    return r.changes > 0;
  }

  reactivate(id: string, at: number, expiresAt: number | null): void {
    this.store.db
      .prepare(
        "UPDATE watch_instances SET status = 'active', stop_reason = NULL, last_error = NULL, failures = 0, expires_at = ?, updated_at = ? WHERE id = ?",
      )
      .run(expiresAt, at, id);
  }

  extend(id: string, expiresAt: number, at: number): void {
    this.store.db.prepare("UPDATE watch_instances SET expires_at = ?, updated_at = ? WHERE id = ?").run(expiresAt, at, id);
  }

  setCadence(id: string, everyMs: number, at: number): void {
    this.store.db.prepare("UPDATE watch_instances SET every_ms = ?, updated_at = ? WHERE id = ?").run(everyMs, at, id);
  }

  resetState(id: string, at: number): void {
    this.store.db.prepare("UPDATE watch_instances SET state = '{}', updated_at = ? WHERE id = ?").run(at, id);
  }

  begin(id: string, at: number): void {
    this.store.db.prepare("UPDATE watch_instances SET last_run_at = ?, updated_at = ? WHERE id = ?").run(at, at, id);
  }

  success(id: string, state: Record<string, unknown> | null | undefined, at: number): void {
    const keep = state === undefined;
    this.store.db
      .prepare(
        `UPDATE watch_instances SET runs = runs + 1, failures = 0, last_error = NULL, updated_at = ?,
         state = CASE WHEN ? THEN state ELSE ? END WHERE id = ?`,
      )
      .run(at, Number(keep), JSON.stringify(state ?? {}), id);
  }

  failure(id: string, error: string, at: number): number {
    this.store.db
      .prepare("UPDATE watch_instances SET runs = runs + 1, failures = failures + 1, last_error = ?, updated_at = ? WHERE id = ?")
      .run(error.slice(0, 1000), at, id);
    return this.must(id).failures;
  }

  lastOkAt(id: string): number | null {
    const row = this.store.db
      .prepare("SELECT MAX(started_at) AS t FROM cron_runs WHERE job_key = ? AND status IN ('success', 'silent', 'done')")
      .get(runKey(id)) as { t: number | null } | undefined;
    return row?.t ?? null;
  }

  setUnhealthy(id: string, at: number | null): void {
    this.store.db.prepare("UPDATE watch_instances SET unhealthy_at = ? WHERE id = ?").run(at, id);
  }

  remove(id: string): void {
    this.store.db.prepare("DELETE FROM cron_runs WHERE job_key = ?").run(runKey(id));
    this.store.db.prepare("DELETE FROM watch_instances WHERE id = ?").run(id);
  }

  addRun(instance: { id: string; watcherId: string }, at: number): string {
    const id = this.store.id();
    this.store.db
      .prepare("INSERT INTO cron_runs(id, job_key, job_id, trigger, status, started_at, detail) VALUES (?,?,?,?,?,?,?)")
      .run(id, runKey(instance.id), instance.watcherId, "scheduled", "running", at, "");
    return id;
  }

  finishRun(id: string, status: WatchRunStatus, detail: string, events: number, at: number): void {
    this.store.db
      .prepare("UPDATE cron_runs SET status = ?, finished_at = ?, detail = ?, events = ? WHERE id = ?")
      .run(status, at, detail.slice(0, 4000), events, id);
  }

  runs(instanceId: string, limit = 50): WatchRun[] {
    const rows = this.store.db
      .prepare("SELECT * FROM cron_runs WHERE job_key = ? ORDER BY started_at DESC, rowid DESC LIMIT ?")
      .all(runKey(instanceId), limit) as RunRow[];
    return rows.map(toRun);
  }

  prune(instanceId: string): void {
    this.store.db
      .prepare(
        `DELETE FROM cron_runs WHERE job_key = ? AND rowid NOT IN
         (SELECT rowid FROM cron_runs WHERE job_key = ? ORDER BY started_at DESC, rowid DESC LIMIT ?)`,
      )
      .run(runKey(instanceId), runKey(instanceId), KEEP_RUNS);
  }

  purgeStale(before: number): number {
    const rows = this.store.db
      .prepare("SELECT id FROM watch_instances WHERE status != 'active' AND origin != 'background' AND updated_at < ?")
      .all(before) as { id: string }[];
    for (const r of rows) this.remove(r.id);
    return rows.length;
  }
}
