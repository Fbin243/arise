import type { Db } from "./db.js";

export interface Catalog {
  source: string;
  fetchedAt: number;
  payload: unknown;
}

export class CatalogsRepo {
  constructor(private readonly db: Db) {}

  get(id: string): Catalog | undefined {
    const row = this.db.get(this.db.qb.selectFrom("catalogs").selectAll().where("id", "=", id));
    if (!row) return undefined;
    return { source: row.source, fetchedAt: row.fetched_at, payload: JSON.parse(row.payload_json) };
  }

  put(id: string, value: Catalog): void {
    const row = { id, source: value.source, fetched_at: value.fetchedAt, payload_json: JSON.stringify(value.payload) };
    this.db.run(
      this.db.qb
        .insertInto("catalogs")
        .values(row)
        .onConflict((c) => c.column("id").doUpdateSet(row)),
    );
  }
}
