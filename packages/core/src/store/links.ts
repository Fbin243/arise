import type { Db } from "./db.js";

export const CALL_PREFIX = "call:";

export function callKind(stepId: string, token: string, slot?: number): string {
  return `${CALL_PREFIX}${stepId}:${token}${slot === undefined ? "" : `:${String(slot)}`}`;
}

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

  callChildren(parentId: string, stepId: string): string[] {
    const prefix = `${CALL_PREFIX}${stepId}:`;
    return this.db
      .all(
        this.db.qb
          .selectFrom("quest_links")
          .select("child_id")
          .where("parent_id", "=", parentId)
          .where("kind", ">=", prefix)
          .where("kind", "<", `${prefix}\uffff`),
      )
      .map((r) => r.child_id);
  }

  callChildrenOf(parentId: string): string[] {
    return this.db
      .all(
        this.db.qb
          .selectFrom("quest_links")
          .select("child_id")
          .where("parent_id", "=", parentId)
          .where("kind", ">=", CALL_PREFIX)
          .where("kind", "<", `${CALL_PREFIX}\uffff`),
      )
      .map((r) => r.child_id);
  }

  callParents(childId: string): string[] {
    const rows = this.db.all(
      this.db.qb
        .selectFrom("quest_links")
        .select("parent_id")
        .where("child_id", "=", childId)
        .where("kind", ">=", CALL_PREFIX)
        .where("kind", "<", `${CALL_PREFIX}\uffff`),
    );
    return [...new Set(rows.map((r) => r.parent_id))];
  }
}
