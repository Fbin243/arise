import { type Selectable, sql } from "kysely";
import type { Db } from "./db.js";
import type { CronRunsTable, CronStateTable, RunStatus, RunTrigger } from "./schema.js";

export type CronStateRow = Selectable<CronStateTable>;
export type CronRunRow = Selectable<CronRunsTable>;

export interface NewCronRun {
  id: string;
  jobKey: string;
  jobId: string;
  trigger: RunTrigger;
  status: RunStatus;
  startedAt: number;
  finishedAt: number | null;
  detail: string;
}

export class CronRepo {
  constructor(private readonly db: Db) {}

  state(key: string): CronStateRow | undefined {
    return this.db.get(this.db.qb.selectFrom("cron_state").selectAll().where("job_key", "=", key));
  }

  saveState(key: string, row: { schedule: string | null; next: number | null; last: number | null; done: boolean }): void {
    this.db.run(
      this.db.qb
        .insertInto("cron_state")
        .values({ job_key: key, schedule: row.schedule, next_run_at: row.next, last_run_at: row.last, done: Number(row.done) })
        .onConflict((oc) =>
          oc.column("job_key").doUpdateSet((eb) => ({
            schedule: eb.ref("excluded.schedule"),
            next_run_at: eb.ref("excluded.next_run_at"),
            last_run_at: sql`COALESCE(excluded.last_run_at, cron_state.last_run_at)`,
            done: eb.ref("excluded.done"),
          })),
        ),
    );
  }

  setScriptState(key: string, state: string | null): void {
    this.db.run(
      this.db.qb
        .insertInto("cron_state")
        .values({ job_key: key, state })
        .onConflict((oc) => oc.column("job_key").doUpdateSet({ state })),
    );
  }

  insertRun(r: NewCronRun): void {
    this.db.run(
      this.db.qb.insertInto("cron_runs").values({
        id: r.id,
        job_key: r.jobKey,
        job_id: r.jobId,
        trigger: r.trigger,
        status: r.status,
        started_at: r.startedAt,
        finished_at: r.finishedAt,
        detail: r.detail,
      }),
    );
  }

  finishRun(id: string, result: { status: RunStatus; finishedAt: number; detail: string; events: number }): void {
    this.db.run(
      this.db.qb
        .updateTable("cron_runs")
        .set({ status: result.status, finished_at: result.finishedAt, detail: result.detail, events: result.events })
        .where("id", "=", id),
    );
  }

  run(id: string): CronRunRow | undefined {
    return this.db.get(this.db.qb.selectFrom("cron_runs").selectAll().where("id", "=", id));
  }

  lastRun(key: string): CronRunRow | undefined {
    return this.db.get(
      this.db.qb
        .selectFrom("cron_runs")
        .selectAll()
        .where("job_key", "=", key)
        .where("status", "!=", "skipped")
        .orderBy("started_at", "desc")
        .orderBy(sql`rowid`, "desc")
        .limit(1),
    );
  }

  runs(key: string, limit: number): CronRunRow[] {
    return this.db.all(
      this.db.qb
        .selectFrom("cron_runs")
        .selectAll()
        .where("job_key", "=", key)
        .orderBy("started_at", "desc")
        .orderBy(sql`rowid`, "desc")
        .limit(limit),
    );
  }
}
