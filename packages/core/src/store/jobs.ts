import { randomUUID } from "node:crypto";
import { type Selectable, sql } from "kysely";
import type { Db } from "./db.js";
import { recordFromText } from "./json.js";
import type { JobsTable } from "./durable-tables.js";

export interface JobRow {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  runAt: number;
  leaseOwner: string | null;
  leaseUntil: number | null;
  attempts: number;
  dedupeKey: string | null;
  nextRunAt: number | null;
  nextPayload: Record<string, unknown> | null;
  failed: number;
  lastError: string | null;
}

export type JobState = "ready" | "scheduled" | "running" | "failed";

export interface JobDepthRow {
  kind: string;
  state: JobState;
  count: number;
}

export interface NewJob {
  kind: string;
  payload: Record<string, unknown>;
  runAt: number;
  dedupeKey?: string;
  id?: string;
}

const LEASE_MS = 30_000;

function toRow(r: Selectable<JobsTable>): JobRow {
  return {
    id: r.id,
    kind: r.kind,
    payload: recordFromText(r.payload),
    runAt: r.run_at,
    leaseOwner: r.lease_owner,
    leaseUntil: r.lease_until,
    attempts: r.attempts,
    dedupeKey: r.dedupe_key,
    nextRunAt: r.next_run_at,
    nextPayload: r.next_payload === null ? null : recordFromText(r.next_payload),
    failed: r.failed,
    lastError: r.last_error,
  };
}

function owned(row: JobRow, owner: string | undefined): boolean {
  return owner === undefined || row.leaseOwner === null || row.leaseOwner === owner;
}

export class JobsRepo {
  constructor(private readonly db: Db) {}

  enqueue(job: NewJob): string | undefined {
    if (job.dedupeKey !== undefined) {
      const existing = this.byDedupe(job.dedupeKey);
      if (existing !== undefined) {
        this.merge(existing, job);
        return existing.id;
      }
    }
    const id = job.id ?? randomUUID();
    this.db.run(
      this.db.qb.insertInto("jobs").values({
        id,
        kind: job.kind,
        payload: JSON.stringify(job.payload),
        run_at: job.runAt,
        attempts: 0,
        dedupe_key: job.dedupeKey ?? null,
        next_run_at: null,
        next_payload: null,
        failed: 0,
        last_error: null,
      }),
    );
    return id;
  }

  private merge(existing: JobRow, job: NewJob): void {
    const payload = JSON.stringify(job.payload);
    if (existing.failed !== 0) {
      this.db.run(
        this.db.qb
          .updateTable("jobs")
          .set({
            kind: job.kind,
            payload,
            run_at: job.runAt,
            attempts: 0,
            lease_owner: null,
            lease_until: null,
            next_run_at: null,
            next_payload: null,
            failed: 0,
            last_error: null,
          })
          .where("id", "=", existing.id),
      );
      return;
    }
    if (existing.leaseOwner !== null) {
      this.db.run(this.db.qb.updateTable("jobs").set({ next_run_at: job.runAt, next_payload: payload }).where("id", "=", existing.id));
      return;
    }
    this.db.run(this.db.qb.updateTable("jobs").set({ payload, run_at: job.runAt }).where("id", "=", existing.id));
  }

  depth(now: number): JobDepthRow[] {
    const state = sql<JobState>`CASE
      WHEN failed <> 0 THEN 'failed'
      WHEN lease_owner IS NOT NULL AND lease_until >= ${now} THEN 'running'
      WHEN run_at <= ${now} THEN 'ready'
      ELSE 'scheduled' END`;
    return this.db.all(
      this.db.qb
        .selectFrom("jobs")
        .select(["kind", state.as("state"), sql<number>`COUNT(*)`.as("count")])
        .groupBy(["kind", sql`2`])
        .orderBy("kind")
        .orderBy(sql`2`),
    );
  }

  get(id: string): JobRow | undefined {
    const row = this.db.get(this.db.qb.selectFrom("jobs").selectAll().where("id", "=", id));
    return row === undefined ? undefined : toRow(row);
  }

  claim(owner: string, now: number, leaseMs = LEASE_MS): JobRow | undefined {
    const due = this.db.get(
      this.db.qb
        .selectFrom("jobs")
        .selectAll()
        .where("run_at", "<=", now)
        .where("failed", "=", 0)
        .where((eb) => eb.or([eb("lease_until", "is", null), eb("lease_until", "<", now)]))
        .orderBy(sql<number>`CASE WHEN kind = 'wait.resolve' THEN 1 ELSE 0 END`)
        .orderBy("run_at")
        .orderBy("id")
        .limit(1),
    );
    if (due === undefined) return undefined;
    const until = now + leaseMs;
    const changed = this.db.run(
      this.db.qb
        .updateTable("jobs")
        .set({ lease_owner: owner, lease_until: until, attempts: sql<number>`attempts + 1` })
        .where("id", "=", due.id)
        .where("failed", "=", 0)
        .where((eb) => eb.or([eb("lease_until", "is", null), eb("lease_until", "<", now)])),
    );
    if (changed === 0) return this.claim(owner, now, leaseMs);
    return this.get(due.id);
  }

  complete(id: string, owner?: string): void {
    const row = this.get(id);
    if (row === undefined || !owned(row, owner)) return;
    if (row.nextRunAt === null) {
      this.db.run(this.db.qb.deleteFrom("jobs").where("id", "=", id));
      return;
    }
    this.db.run(
      this.db.qb
        .updateTable("jobs")
        .set({
          run_at: row.nextRunAt,
          payload: JSON.stringify(row.nextPayload ?? row.payload),
          next_run_at: null,
          next_payload: null,
          lease_owner: null,
          lease_until: null,
          attempts: 0,
          failed: 0,
          last_error: null,
        })
        .where("id", "=", id),
    );
  }

  renew(id: string, owner: string, until: number): boolean {
    return (
      this.db.run(
        this.db.qb
          .updateTable("jobs")
          .set({ lease_until: sql<number>`max(coalesce(lease_until, 0), ${until})` })
          .where("id", "=", id)
          .where("lease_owner", "=", owner)
          .where("failed", "=", 0),
      ) > 0
    );
  }

  retry(id: string, runAt: number, owner?: string, detail?: string): void {
    const row = this.get(id);
    if (row === undefined || !owned(row, owner)) return;
    this.db.run(
      this.db.qb
        .updateTable("jobs")
        .set({
          run_at: runAt,
          lease_owner: null,
          lease_until: null,
          ...(detail === undefined ? {} : { last_error: detail.slice(0, 4000) }),
        })
        .where("id", "=", id),
    );
  }

  fail(id: string, detail: string, owner?: string): "failed" | "continued" | "stale" {
    const row = this.get(id);
    if (row === undefined || !owned(row, owner)) return "stale";
    if (row.nextRunAt !== null) {
      this.complete(id, owner);
      return "continued";
    }
    this.db.run(
      this.db.qb
        .updateTable("jobs")
        .set({ failed: 1, last_error: detail.slice(0, 4000), lease_owner: null, lease_until: null })
        .where("id", "=", id),
    );
    return "failed";
  }

  failed(): JobRow[] {
    return this.db.all(this.db.qb.selectFrom("jobs").selectAll().where("failed", "=", 1).orderBy("run_at").orderBy("id")).map(toRow);
  }

  due(now: number): JobRow[] {
    const rows = this.db.all(
      this.db.qb
        .selectFrom("jobs")
        .selectAll()
        .where("run_at", "<=", now)
        .where("failed", "=", 0)
        .where((eb) => eb.or([eb("lease_until", "is", null), eb("lease_until", "<", now)]))
        .orderBy("run_at")
        .orderBy("id"),
    );
    return rows.map(toRow);
  }

  byDedupe(key: string): JobRow | undefined {
    const row = this.db.get(this.db.qb.selectFrom("jobs").selectAll().where("dedupe_key", "=", key));
    return row === undefined ? undefined : toRow(row);
  }

  removeByDedupe(key: string): void {
    this.db.run(this.db.qb.deleteFrom("jobs").where("dedupe_key", "=", key));
  }
}
