import { randomUUID } from "node:crypto";
import { type Selectable, sql } from "kysely";
import type { NewWatchInstance, WatchInstance, WatchRun } from "../watch/records.js";
import type { Db } from "./db.js";
import { recordFromText, stringsFromText } from "./json.js";
import type { CronRunsTable, WatchInstancesTable, WatchRunStatus, WatchStatus } from "./schema.js";
import { withTx } from "./uow.js";

const KEEP_RUNS = 100;
const WATCH_KEY_PREFIX = "watch:";

function runKey(instanceId: string): string {
  return `${WATCH_KEY_PREFIX}${instanceId}`;
}

function stringMap(text: string): Record<string, string> {
  return Object.fromEntries(Object.entries(recordFromText(text)).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
}

function toInstance(r: Selectable<WatchInstancesTable>): WatchInstance {
  return {
    id: r.id,
    key: r.key,
    watcherId: r.watcher_id,
    params: stringMap(r.params),
    origin: r.origin,
    questId: r.quest_id,
    sessionId: r.session_id,
    deliver: stringsFromText(r.deliver),
    everyMs: r.every_ms,
    expiresAt: r.expires_at,
    state: recordFromText(r.state),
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

function toRun(r: Selectable<CronRunsTable>): WatchRun {
  return {
    id: r.id,
    instanceId: r.job_key.slice(WATCH_KEY_PREFIX.length),
    status: r.status === "skipped" ? "fail" : r.status,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    detail: r.detail,
    events: r.events,
  };
}

export class WatchRepo {
  constructor(private readonly db: Db) {}

  create(input: NewWatchInstance, at: number): WatchInstance {
    const id = randomUUID();
    this.db.run(
      this.db.qb.insertInto("watch_instances").values({
        id,
        key: input.key ?? null,
        watcher_id: input.watcherId,
        params: JSON.stringify(input.params),
        origin: input.origin,
        quest_id: input.questId ?? null,
        session_id: input.sessionId ?? null,
        deliver: input.deliver === undefined ? null : JSON.stringify(input.deliver),
        every_ms: input.everyMs,
        expires_at: input.expiresAt ?? null,
        created_at: at,
        updated_at: at,
      }),
    );
    return this.must(id);
  }

  get(id: string): WatchInstance | undefined {
    const row = this.db.get(this.db.qb.selectFrom("watch_instances").selectAll().where("id", "=", id));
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
    const rows = this.db.all(this.db.qb.selectFrom("watch_instances").selectAll().where("id", "like", `${prefix}%`));
    const only = rows.length === 1 ? rows[0] : undefined;
    return only === undefined ? undefined : toInstance(only);
  }

  byKey(key: string): WatchInstance | undefined {
    const row = this.db.get(this.db.qb.selectFrom("watch_instances").selectAll().where("key", "=", key));
    return row === undefined ? undefined : toInstance(row);
  }

  list(filter: { status?: WatchStatus; questId?: string; watcherId?: string } = {}): WatchInstance[] {
    const rows = this.db.all(
      this.db.qb.selectFrom("watch_instances").selectAll().orderBy("created_at", "desc").orderBy(sql`rowid`, "desc"),
    );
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
    const changed = this.db.run(
      this.db.qb
        .updateTable("watch_instances")
        .set({ status, stop_reason: reason, updated_at: at })
        .where("id", "=", id)
        .where("status", "=", "active"),
    );
    return changed > 0;
  }

  reactivate(id: string, at: number, expiresAt: number | null): void {
    this.db.run(
      this.db.qb
        .updateTable("watch_instances")
        .set({ status: "active", stop_reason: null, last_error: null, failures: 0, expires_at: expiresAt, updated_at: at })
        .where("id", "=", id),
    );
  }

  extend(id: string, expiresAt: number, at: number): void {
    this.db.run(this.db.qb.updateTable("watch_instances").set({ expires_at: expiresAt, updated_at: at }).where("id", "=", id));
  }

  setCadence(id: string, everyMs: number, at: number): void {
    this.db.run(this.db.qb.updateTable("watch_instances").set({ every_ms: everyMs, updated_at: at }).where("id", "=", id));
  }

  bindParameters(id: string, watcherId: string, params: Record<string, string>): void {
    this.db.run(
      this.db.qb
        .updateTable("watch_instances")
        .set({ watcher_id: watcherId, params: JSON.stringify(params), state: "{}" })
        .where("id", "=", id),
    );
  }

  resetState(id: string, at: number): void {
    this.db.run(this.db.qb.updateTable("watch_instances").set({ state: "{}", updated_at: at }).where("id", "=", id));
  }

  begin(id: string, at: number): void {
    this.db.run(this.db.qb.updateTable("watch_instances").set({ last_run_at: at, updated_at: at }).where("id", "=", id));
  }

  success(id: string, state: Record<string, unknown> | null | undefined, at: number): void {
    const base = { runs: sql<number>`runs + 1`, failures: 0, last_error: null, updated_at: at };
    const set = state === undefined ? base : { ...base, state: JSON.stringify(state ?? {}) };
    this.db.run(this.db.qb.updateTable("watch_instances").set(set).where("id", "=", id));
  }

  failure(id: string, error: string, at: number): number {
    this.db.run(
      this.db.qb
        .updateTable("watch_instances")
        .set({ runs: sql<number>`runs + 1`, failures: sql<number>`failures + 1`, last_error: error.slice(0, 1000), updated_at: at })
        .where("id", "=", id),
    );
    return this.must(id).failures;
  }

  lastOkAt(id: string): number | null {
    const row = this.db.get(
      this.db.qb
        .selectFrom("cron_runs")
        .select(sql<number | null>`MAX(started_at)`.as("t"))
        .where("job_key", "=", runKey(id))
        .where("status", "in", ["success", "silent", "done"]),
    );
    return row?.t ?? null;
  }

  setUnhealthy(id: string, at: number | null): void {
    this.db.run(this.db.qb.updateTable("watch_instances").set({ unhealthy_at: at }).where("id", "=", id));
  }

  remove(id: string): void {
    withTx(this.db, () => {
      this.db.run(this.db.qb.deleteFrom("cron_runs").where("job_key", "=", runKey(id)));
      this.db.run(this.db.qb.deleteFrom("watch_instances").where("id", "=", id));
    });
  }

  addRun(instance: { id: string; watcherId: string }, at: number): string {
    const id = randomUUID();
    this.db.run(
      this.db.qb.insertInto("cron_runs").values({
        id,
        job_key: runKey(instance.id),
        job_id: instance.watcherId,
        trigger: "scheduled",
        status: "running",
        started_at: at,
        detail: "",
      }),
    );
    return id;
  }

  finishRun(id: string, result: { status: WatchRunStatus; detail: string; events: number; at: number }): void {
    this.db.run(
      this.db.qb
        .updateTable("cron_runs")
        .set({ status: result.status, finished_at: result.at, detail: result.detail.slice(0, 4000), events: result.events })
        .where("id", "=", id),
    );
  }

  runs(instanceId: string, limit = 50): WatchRun[] {
    const rows = this.db.all(
      this.db.qb
        .selectFrom("cron_runs")
        .selectAll()
        .where("job_key", "=", runKey(instanceId))
        .orderBy("started_at", "desc")
        .orderBy(sql`rowid`, "desc")
        .limit(limit),
    );
    return rows.map(toRun);
  }

  prune(instanceId: string): void {
    const keep = this.db.qb
      .selectFrom("cron_runs")
      .select(sql<number>`rowid`.as("rowid"))
      .where("job_key", "=", runKey(instanceId))
      .orderBy("started_at", "desc")
      .orderBy(sql`rowid`, "desc")
      .limit(KEEP_RUNS);
    this.db.run(this.db.qb.deleteFrom("cron_runs").where("job_key", "=", runKey(instanceId)).where(sql`rowid`, "not in", keep));
  }

  purgeStale(before: number): number {
    const rows = this.db.all(
      this.db.qb
        .selectFrom("watch_instances")
        .select("id")
        .where("status", "!=", "active")
        .where("origin", "!=", "background")
        .where("updated_at", "<", before),
    );
    for (const r of rows) this.remove(r.id);
    return rows.length;
  }
}
