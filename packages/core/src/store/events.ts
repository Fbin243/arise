import { randomUUID } from "node:crypto";
import type { BusEvent } from "@arise/sdk/plugin";
import { type Selectable, sql } from "kysely";
import type { Db } from "./db.js";
import { recordFromText } from "./json.js";
import type { EventsTable } from "./schema.js";

export interface StoredEvent extends BusEvent {
  rowid: number;
  publishedAt: number | null;
}

type EventRow = Selectable<EventsTable> & { rowid: number };

function toBusEvent(r: Selectable<EventsTable>): BusEvent {
  return { id: r.id, name: r.name, key: r.key, payload: recordFromText(r.payload), source: r.source, createdAt: r.created_at };
}

function toStored(r: EventRow): StoredEvent {
  return { ...toBusEvent(r), rowid: r.rowid, publishedAt: r.published_at };
}

export class EventsRepo {
  constructor(private readonly db: Db) {}

  add(e: { id?: string; name: string; payload: Record<string, unknown>; key?: string; source: string }): BusEvent | undefined {
    const id = e.id ?? randomUUID();
    const createdAt = Date.now();
    const inserted = this.db.run(
      this.db.qb
        .insertInto("events")
        .values({
          id,
          name: e.name,
          key: e.key ?? null,
          payload: JSON.stringify(e.payload),
          source: e.source,
          created_at: createdAt,
          published_at: null,
        })
        .orIgnore(),
    );
    if (inserted === 0) {
      if (e.key !== undefined) {
        this.db.run(this.db.qb.updateTable("events").set({ created_at: createdAt }).where("name", "=", e.name).where("key", "=", e.key));
      }
      return undefined;
    }
    return { id, name: e.name, key: e.key ?? null, payload: e.payload, source: e.source, createdAt };
  }

  remove(name: string, key: string): void {
    this.db.run(this.db.qb.deleteFrom("events").where("name", "=", name).where("key", "=", key));
  }

  bus(names: string[], since: number): BusEvent[] {
    if (names.length === 0) return [];
    const rows = this.db.all(
      this.db.qb
        .selectFrom("events")
        .selectAll()
        .where("name", "in", names)
        .where("created_at", ">=", since)
        .orderBy("created_at")
        .orderBy(sql`rowid`),
    );
    return rows.map(toBusEvent);
  }

  recent(limit: number): BusEvent[] {
    const rows = this.db.all(
      this.db.qb.selectFrom("events").selectAll().orderBy("created_at", "desc").orderBy(sql`rowid`, "desc").limit(limit),
    );
    return rows.map(toBusEvent);
  }

  maxRowid(): number {
    const row = this.db.get(this.db.qb.selectFrom("events").select(sql<number | null>`MAX(rowid)`.as("n")));
    return row?.n ?? 0;
  }

  position(id: string): number {
    return this.db.get(this.db.qb.selectFrom("events").select(sql<number>`rowid`.as("n")).where("id", "=", id))?.n ?? 0;
  }

  after(name: string, cursor: number): StoredEvent[] {
    const rows = this.db.all(
      this.db.qb
        .selectFrom("events")
        .selectAll()
        .select(sql<number>`rowid`.as("rowid"))
        .where("name", "=", name)
        .where(sql`rowid`, ">", cursor)
        .orderBy(sql`rowid`),
    );
    return rows.map((r) => toStored(r as EventRow));
  }

  get(id: string): BusEvent | undefined {
    const row = this.db.get(this.db.qb.selectFrom("events").selectAll().where("id", "=", id));
    return row === undefined ? undefined : toBusEvent(row);
  }

  byKey(name: string, key: string): BusEvent | undefined {
    const row = this.db.get(this.db.qb.selectFrom("events").selectAll().where("name", "=", name).where("key", "=", key));
    return row === undefined ? undefined : toBusEvent(row);
  }

  unpublished(): StoredEvent[] {
    const rows = this.db.all(
      this.db.qb
        .selectFrom("events")
        .selectAll()
        .select(sql<number>`rowid`.as("rowid"))
        .where("published_at", "is", null)
        .orderBy(sql`rowid`),
    );
    return rows.map((r) => toStored(r as EventRow));
  }

  markPublished(id: string, at: number): void {
    this.db.run(this.db.qb.updateTable("events").set({ published_at: at }).where("id", "=", id).where("published_at", "is", null));
  }
}
