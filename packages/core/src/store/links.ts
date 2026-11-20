import type { Db } from "./db.js";

export class LinksRepo {
  constructor(private readonly db: Db) {}

  add(parentId: string, childId: string, kind: string): void {
    this.db.run(this.db.qb.insertInto("quest_links").values({ parent_id: parentId, child_id: childId, kind }).orIgnore());
  }

  children(parentId: string, kind?: string): string[] {
    const base = this.db.qb.selectFrom("quest_links").select("child_id").where("parent_id", "=", parentId);
    return this.db.all(kind === undefined ? base : base.where("kind", "=", kind)).map((r) => r.child_id);
  }

  parents(childId: string, kind?: string): string[] {
    const base = this.db.qb.selectFrom("quest_links").select("parent_id").where("child_id", "=", childId);
    return this.db.all(kind === undefined ? base : base.where("kind", "=", kind)).map((r) => r.parent_id);
  }
}
