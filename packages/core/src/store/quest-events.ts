import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import type { Db } from "./db.js";

export interface QuestEventRow {
  id: string;
  kind: string;
  detail: string;
  ts: number;
}

export class QuestEventsRepo {
  constructor(private readonly db: Db) {}

  add(questId: string, kind: string, detail: string): void {
    this.db.run(this.db.qb.insertInto("quest_events").values({ id: randomUUID(), quest_id: questId, kind, detail, ts: Date.now() }));
  }

  list(questId: string): QuestEventRow[] {
    return this.db.all(
      this.db.qb
        .selectFrom("quest_events")
        .select(["id", "kind", "detail", "ts"])
        .where("quest_id", "=", questId)
        .orderBy("ts")
        .orderBy(sql`rowid`),
    );
  }

  questIdOf(eventId: string): string | undefined {
    return this.db.get(this.db.qb.selectFrom("quest_events").select("quest_id").where("id", "=", eventId))?.quest_id;
  }

  recent(questId: string, limit: number): QuestEventRow[] {
    return this.db
      .all(
        this.db.qb
          .selectFrom("quest_events")
          .select(["id", "kind", "detail", "ts"])
          .where("quest_id", "=", questId)
          .orderBy("ts", "desc")
          .orderBy(sql`rowid`, "desc")
          .limit(limit),
      )
      .reverse();
  }
}
