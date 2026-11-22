import { randomUUID } from "node:crypto";
import type { Db } from "./db.js";
import { sql } from "kysely";
import { recordFromText } from "./json.js";

export interface WaitBinding {
  token: string;
  questId: string;
  stepId: string;
  cursor: number;
  watch: Record<string, unknown>;
}

export class WaitBindingsRepo {
  constructor(private readonly db: Db) {}

  create(input: Omit<WaitBinding, "token">): WaitBinding {
    const binding = { ...input, token: randomUUID() };
    this.db.run(
      this.db.qb.insertInto("wait_bindings").values({
        token: binding.token,
        quest_id: input.questId,
        step_id: input.stepId,
        cursor: input.cursor,
        watch_json: JSON.stringify(input.watch),
      }),
    );
    return binding;
  }

  get(token: string): WaitBinding | undefined {
    const row = this.db.get(this.db.qb.selectFrom("wait_bindings").selectAll().where("token", "=", token));
    return row === undefined
      ? undefined
      : {
          token: row.token,
          questId: row.quest_id,
          stepId: row.step_id,
          cursor: row.cursor,
          watch: recordFromText(row.watch_json),
        };
  }

  forStep(questId: string, stepId: string): WaitBinding | undefined {
    const row = this.db.get(
      this.db.qb.selectFrom("wait_bindings").select("token").where("quest_id", "=", questId).where("step_id", "=", stepId),
    );
    return row === undefined ? undefined : this.get(row.token);
  }

  dropStep(questId: string, stepId: string): void {
    const binding = this.forStep(questId, stepId);
    if (binding === undefined) return;
    this.db.run(this.db.qb.deleteFrom("triggers").where("wait_token", "=", binding.token));
    this.db.run(this.db.qb.deleteFrom("jobs").where("dedupe_key", "=", `wait-timeout:${binding.token}`));
    this.db.run(this.db.qb.deleteFrom("wait_bindings").where("token", "=", binding.token));
  }

  candidate(input: { token: string; triggerId: string; eventId: string; outcome: "success" | "fail" }): void {
    this.db.run(
      this.db.qb
        .insertInto("wait_candidates")
        .values({
          token: input.token,
          trigger_id: input.triggerId,
          event_id: input.eventId,
          outcome: input.outcome,
        })
        .onConflict((oc) => oc.doNothing()),
    );
  }

  choice(token: string): { eventId: string; outcome: "success" | "fail" } | undefined {
    const row = this.db.get(
      this.db.qb
        .selectFrom("wait_candidates")
        .innerJoin("events", "events.id", "wait_candidates.event_id")
        .select(["wait_candidates.event_id", "outcome"])
        .where("token", "=", token)
        .orderBy("outcome")
        .orderBy(sql`events.rowid`)
        .limit(1),
    );
    return row === undefined ? undefined : { eventId: row.event_id, outcome: row.outcome };
  }

  pending(token: string): boolean {
    return (
      this.db.get(
        this.db.qb
          .selectFrom("trigger_runs")
          .innerJoin("triggers", "triggers.id", "trigger_runs.trigger_id")
          .select("trigger_runs.event_id")
          .where("triggers.wait_token", "=", token)
          .where("trigger_runs.status", "=", "pending")
          .where(sql<string>`json_extract(triggers.then_json, '$.uses')`, "=", "wait.resolve")
          .limit(1),
      ) !== undefined
    );
  }
}
