import type { Db } from "./db.js";

export class LabelsRepo {
  constructor(private readonly db: Db) {}

  all(questId: string): Record<string, string> {
    const rows = this.db.all(this.db.qb.selectFrom("quest_labels").select(["key", "value"]).where("quest_id", "=", questId).orderBy("key"));
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  set(questId: string, key: string, value: string): void {
    this.db.run(
      this.db.qb
        .insertInto("quest_labels")
        .values({ quest_id: questId, key, value })
        .onConflict((oc) => oc.columns(["quest_id", "key"]).doUpdateSet({ value })),
    );
  }

  remove(questId: string, key: string): void {
    this.db.run(this.db.qb.deleteFrom("quest_labels").where("quest_id", "=", questId).where("key", "=", key));
  }

  questsWith(key: string, value: string): string[] {
    return this.db
      .all(this.db.qb.selectFrom("quest_labels").select("quest_id").where("key", "=", key).where("value", "=", value))
      .map((r) => r.quest_id);
  }
}
