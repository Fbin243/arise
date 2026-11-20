import { randomUUID } from "node:crypto";
import { type Selectable, sql } from "kysely";
import type { Db } from "./db.js";
import type { WebhookDeliveriesTable } from "./schema.js";

export type WebhookDeliveryRow = Selectable<WebhookDeliveriesTable>;

export interface WebhookDeliveryOutcome {
  status: string;
  detail: string;
  events: number;
  actions: number;
}

export class DeliveriesRepo {
  constructor(private readonly db: Db) {}

  claim(id: string): boolean {
    return this.db.run(this.db.qb.insertInto("deliveries").values({ id, received_at: Date.now() }).orIgnore()) === 1;
  }
}

export class WebhookDeliveriesRepo {
  constructor(private readonly db: Db) {}

  record(webhookId: string, o: WebhookDeliveryOutcome): string {
    const id = randomUUID();
    this.db.run(
      this.db.qb.insertInto("webhook_deliveries").values({
        id,
        webhook_id: webhookId,
        received_at: Date.now(),
        status: o.status,
        detail: o.detail,
        events: o.events,
        actions: o.actions,
      }),
    );
    return id;
  }

  update(id: string, o: WebhookDeliveryOutcome): void {
    this.db.run(
      this.db.qb
        .updateTable("webhook_deliveries")
        .set({ status: o.status, detail: o.detail, events: o.events, actions: o.actions })
        .where("id", "=", id),
    );
  }

  get(id: string): WebhookDeliveryRow | undefined {
    return this.db.get(this.db.qb.selectFrom("webhook_deliveries").selectAll().where("id", "=", id));
  }

  list(webhookId: string, limit: number): WebhookDeliveryRow[] {
    return this.db.all(
      this.db.qb
        .selectFrom("webhook_deliveries")
        .selectAll()
        .where("webhook_id", "=", webhookId)
        .orderBy("received_at", "desc")
        .orderBy(sql`rowid`, "desc")
        .limit(limit),
    );
  }
}
