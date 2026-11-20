import { randomUUID } from "node:crypto";
import type { Selectable } from "kysely";
import type { Db } from "./db.js";
import { recordFromText } from "./json.js";
import type { SubscriptionsTable } from "./durable-tables.js";

export interface SubscriptionRow {
  id: string;
  questId: string;
  stepId: string;
  eventName: string;
  correlationKey: string | null;
  matchExpr: Record<string, unknown>;
  cursor: number;
}

export interface NewSubscription {
  questId: string;
  stepId: string;
  eventName: string;
  correlationKey?: string;
  matchExpr?: Record<string, unknown>;
  cursor?: number;
}

function toRow(r: Selectable<SubscriptionsTable>): SubscriptionRow {
  return {
    id: r.id,
    questId: r.quest_id,
    stepId: r.step_id,
    eventName: r.event_name,
    correlationKey: r.correlation_key === "" ? null : r.correlation_key,
    matchExpr: recordFromText(r.match_expr),
    cursor: r.cursor,
  };
}

export class SubscriptionsRepo {
  constructor(private readonly db: Db) {}

  add(input: NewSubscription): SubscriptionRow {
    const id = randomUUID();
    this.db.run(
      this.db.qb
        .insertInto("subscriptions")
        .values({
          id,
          quest_id: input.questId,
          step_id: input.stepId,
          event_name: input.eventName,
          correlation_key: input.correlationKey ?? "",
          match_expr: JSON.stringify(input.matchExpr ?? {}),
          cursor: input.cursor ?? 0,
        })
        .onConflict((oc) =>
          oc.columns(["quest_id", "step_id", "event_name", "correlation_key"]).doUpdateSet({
            match_expr: JSON.stringify(input.matchExpr ?? {}),
            cursor: input.cursor ?? 0,
          }),
        ),
    );
    const row = this.db.get(
      this.db.qb
        .selectFrom("subscriptions")
        .selectAll()
        .where("quest_id", "=", input.questId)
        .where("step_id", "=", input.stepId)
        .where("event_name", "=", input.eventName)
        .where("correlation_key", "=", input.correlationKey ?? ""),
    );
    if (row === undefined) throw new Error("subscription missing after insert");
    return toRow(row);
  }

  matching(eventName: string, correlationKey?: string): SubscriptionRow[] {
    let query = this.db.qb.selectFrom("subscriptions").selectAll().where("event_name", "=", eventName);
    if (correlationKey !== undefined) {
      query = query.where((eb) =>
        eb.or([eb("correlation_key", "is", null), eb("correlation_key", "=", ""), eb("correlation_key", "=", correlationKey)]),
      );
    }
    return this.db.all(query).map(toRow);
  }

  setCursor(id: string, cursor: number): void {
    this.db.run(this.db.qb.updateTable("subscriptions").set({ cursor }).where("id", "=", id));
  }

  dropStep(questId: string, stepId: string): void {
    this.db.run(this.db.qb.deleteFrom("subscriptions").where("quest_id", "=", questId).where("step_id", "=", stepId));
  }

  dropQuest(questId: string): void {
    this.db.run(this.db.qb.deleteFrom("subscriptions").where("quest_id", "=", questId));
  }

  list(questId: string, stepId?: string): SubscriptionRow[] {
    let query = this.db.qb.selectFrom("subscriptions").selectAll().where("quest_id", "=", questId);
    if (stepId !== undefined) query = query.where("step_id", "=", stepId);
    return this.db.all(query).map(toRow);
  }
}
