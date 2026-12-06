import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import type { Db } from "./db.js";

export const QUEST_EVENT_LOOKUP_SQL = "CREATE INDEX quest_events_lookup ON quest_events(quest_id, kind, ts);";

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

  latestBetween(questId: string, kind: string, from: number, to: number): QuestEventRow | undefined {
    return this.db.get(
      this.db.qb
        .selectFrom("quest_events")
        .select(["id", "kind", "detail", "ts"])
        .where("quest_id", "=", questId)
        .where("kind", "=", kind)
        .where("ts", ">=", from)
        .where("ts", "<=", to)
        .orderBy("ts", "desc")
        .orderBy(sql`rowid`, "desc")
        .limit(1),
    );
  }

  questIdOf(eventId: string): string | undefined {
    return this.db.get(this.db.qb.selectFrom("quest_events").select("quest_id").where("id", "=", eventId))?.quest_id;
  }
}
