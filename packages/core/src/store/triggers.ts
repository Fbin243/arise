import type { Selectable } from "kysely";
import type { Db } from "./db.js";
import { recordFromText } from "./json.js";
import type { TriggerRunsTable, TriggersTable } from "./durable-tables.js";
import { withTx } from "./uow.js";

export interface TriggerRow {
  id: string;
  source: string;
  when: string[];
  ifExpr: string | null;
  filterScript: string | null;
  dedupeKey: string | null;
  debounceMs: number | null;
  maxWaitMs?: number | null;
  rateLimit: string | null;
  concurrency: number | null;
  then: Record<string, unknown>;
  waitToken?: string | null;
}

export interface TriggerRunRow {
  triggerId: string;
  eventId: string;
  dedupeKey: string;
  status: string;
  at: number;
}

export type NewTrigger = TriggerRow;

export type RunStart = "new" | "pending" | "seen";

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
}

function toTrigger(r: Selectable<TriggersTable>): TriggerRow {
  return {
    id: r.id,
    source: r.source,
    when: stringsOf(JSON.parse(r.when_json) as unknown),
    ifExpr: r.if_expr,
    filterScript: r.filter_script,
    dedupeKey: r.dedupe_key,
    debounceMs: r.debounce_ms,
    maxWaitMs: r.max_wait_ms,
    rateLimit: r.rate_limit,
    concurrency: r.concurrency,
    then: recordFromText(r.then_json),
    waitToken: r.wait_token,
  };
}

function toRun(r: Selectable<TriggerRunsTable>): TriggerRunRow {
  return { triggerId: r.trigger_id, eventId: r.event_id, dedupeKey: r.dedupe_key, status: r.status, at: r.at };
}

export class TriggersRepo {
  constructor(private readonly db: Db) {}

  replaceAll(rows: NewTrigger[]): void {
    withTx(this.db, () => {
      this.db.run(this.db.qb.deleteFrom("triggers").where("wait_token", "is", null));
      for (const row of rows) this.insert(row);
    });
  }

  insert(row: NewTrigger): void {
    this.db.run(
      this.db.qb.insertInto("triggers").values({
        id: row.id,
        source: row.source,
        when_json: JSON.stringify(row.when),
        if_expr: row.ifExpr,
        filter_script: row.filterScript,
        dedupe_key: row.dedupeKey,
        debounce_ms: row.debounceMs,
        max_wait_ms: row.maxWaitMs ?? null,
        rate_limit: row.rateLimit,
        concurrency: row.concurrency,
        then_json: JSON.stringify(row.then),
        wait_token: row.waitToken ?? null,
      }),
    );
    for (const name of row.when) {
      this.db.run(
        this.db.qb
          .insertInto("trigger_when")
          .values({ trigger_id: row.id, event_name: name })
          .onConflict((oc) => oc.doNothing()),
      );
    }
  }

  byEvent(eventName: string): TriggerRow[] {
    const ids = this.db.all(this.db.qb.selectFrom("trigger_when").select("trigger_id").where("event_name", "=", eventName));
    if (ids.length === 0) return [];
    const rows = this.db.all(
      this.db.qb
        .selectFrom("triggers")
        .selectAll()
        .where(
          "id",
          "in",
          ids.map((r) => r.trigger_id),
        ),
    );
    return rows.map(toTrigger);
  }

  get(id: string): TriggerRow | undefined {
    const row = this.db.get(this.db.qb.selectFrom("triggers").selectAll().where("id", "=", id));
    return row === undefined ? undefined : toTrigger(row);
  }

  list(): TriggerRow[] {
    return this.db.all(this.db.qb.selectFrom("triggers").selectAll().orderBy("id")).map(toTrigger);
  }

  beginRun(input: { triggerId: string; eventId: string; dedupeKey: string; at: number; rearm?: boolean }): RunStart {
    const have = this.runOf(input.triggerId, input.dedupeKey);
    if (have === undefined) {
      this.db.run(
        this.db.qb.insertInto("trigger_runs").values({
          trigger_id: input.triggerId,
          event_id: input.eventId,
          dedupe_key: input.dedupeKey,
          status: "pending",
          at: input.at,
        }),
      );
      return "new";
    }
    if (have.status === "pending") {
      if (input.rearm === true) {
        this.db.run(
          this.db.qb
            .updateTable("trigger_runs")
            .set({ event_id: input.eventId })
            .where("trigger_id", "=", input.triggerId)
            .where("dedupe_key", "=", input.dedupeKey),
        );
      }
      return "pending";
    }
    if (input.rearm !== true && have.status !== "fail") return "seen";
    this.db.run(
      this.db.qb
        .updateTable("trigger_runs")
        .set({ event_id: input.eventId, status: "pending", at: input.at })
        .where("trigger_id", "=", input.triggerId)
        .where("dedupe_key", "=", input.dedupeKey),
    );
    return "new";
  }

  finishRun(triggerId: string, eventId: string, status: string, at: number): void {
    this.db.run(
      this.db.qb.updateTable("trigger_runs").set({ status, at }).where("trigger_id", "=", triggerId).where("event_id", "=", eventId),
    );
  }

  countSince(triggerId: string, since: number): number {
    const row = this.db.get(
      this.db.qb
        .selectFrom("trigger_runs")
        .select((eb) => eb.fn.countAll<number>().as("n"))
        .where("trigger_id", "=", triggerId)
        .where("at", ">", since),
    );
    return Number(row?.n ?? 0);
  }

  pendingRuns(): TriggerRunRow[] {
    return this.db.all(this.db.qb.selectFrom("trigger_runs").selectAll().where("status", "=", "pending").orderBy("at")).map(toRun);
  }

  runOf(triggerId: string, dedupeKey: string): TriggerRunRow | undefined {
    const row = this.db.get(
      this.db.qb.selectFrom("trigger_runs").selectAll().where("trigger_id", "=", triggerId).where("dedupe_key", "=", dedupeKey),
    );
    return row === undefined ? undefined : toRun(row);
  }
}
