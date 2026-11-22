import type { Db } from "./db.js";

export interface ChangeRow {
  seq: number;
  entity: string;
  entity_id: string;
  op: string;
  ts: number;
}

export class ChangesRepo {
  constructor(private readonly db: Db) {}

  since(seq: number, limit = 500): ChangeRow[] {
    return this.db.all(this.db.qb.selectFrom("change_log").selectAll().where("seq", ">", seq).orderBy("seq").limit(limit));
  }

  latest(): number {
    return this.db.get(this.db.qb.selectFrom("change_log").select((eb) => eb.fn.coalesce(eb.fn.max("seq"), eb.lit(0)).as("seq")))?.seq ?? 0;
  }
}
