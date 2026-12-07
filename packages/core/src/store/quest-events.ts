import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import type { Db } from "./db.js";

export const CONVERSATION_INDEX_SQL = `
CREATE INDEX quest_event_conversation ON quest_events(
  quest_id, CASE WHEN json_valid(detail) THEN json_extract(detail, '$.step') END
) WHERE kind IN ('chat.user', 'chat.reply', 'chat.error', 'chat.applied');
CREATE INDEX quest_event_response ON quest_events(
  quest_id, CASE WHEN json_valid(detail) THEN json_extract(detail, '$.request') END
) WHERE kind IN ('chat.reply', 'chat.error');
CREATE INDEX quest_event_kind ON quest_events(quest_id, kind);
`;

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

  conversation(questId: string, step: string, before?: number) {
    let query = this.db.qb
      .selectFrom("quest_events")
      .select(["id", "kind", "detail", "ts", sql<number>`rowid`.as("cursor")])
      .where("quest_id", "=", questId)
      .where("kind", "in", ["chat.user", "chat.reply", "chat.error", "chat.applied"])
      .where(sql<string>`CASE WHEN json_valid(detail) THEN json_extract(detail, '$.step') END`, "=", step);
    if (before !== undefined) query = query.where(sql<number>`rowid`, "<", before);
    return this.db.all(query.orderBy(sql`rowid desc`).limit(51)).reverse();
  }

  conversationResult(questId: string, request: string): boolean {
    return (
      this.db.get(
        this.db.qb
          .selectFrom("quest_events")
          .select("id")
          .where("quest_id", "=", questId)
          .where("kind", "in", ["chat.reply", "chat.error"])
          .where(sql<string>`CASE WHEN json_valid(detail) THEN json_extract(detail, '$.request') END`, "=", request)
          .limit(1),
      ) !== undefined
    );
  }

  nextConversation(questId: string, after = 0) {
    return this.db.get(
      this.db.qb
        .selectFrom("quest_events")
        .select([sql<string>`json_extract(detail, '$.request')`.as("request"), sql<number>`rowid`.as("cursor")])
        .where("quest_id", "=", questId)
        .where("kind", "=", "chat.user")
        .where(sql<number>`rowid`, ">", after)
        .orderBy(sql`rowid`)
        .limit(1),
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
