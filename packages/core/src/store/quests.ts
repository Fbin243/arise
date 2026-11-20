import { type Selectable, type Updateable, sql } from "kysely";
import type { Db } from "./db.js";
import type { QuestsTable } from "./schema.js";

export type QuestRow = Selectable<QuestsTable>;
export type QuestPatch = Omit<Updateable<QuestsTable>, "id" | "created_at">;

export interface NewQuest {
  id: string;
  repoId: string | null;
  title: string;
  prompt: string;
  branch: string;
  pipeline: string;
  at: number;
}

export function repoIdOf(q: Pick<QuestRow, "id" | "repo_id">): string {
  if (q.repo_id === null) throw new Error(`quest ${q.id} has no repository`);
  return q.repo_id;
}

export class QuestsRepo {
  constructor(private readonly db: Db) {}

  get(id: string): QuestRow | undefined {
    return this.db.get(this.db.qb.selectFrom("quests").selectAll().where("id", "=", id));
  }

  must(id: string): QuestRow {
    const row = this.get(id);
    if (!row) throw new Error(`quest not found: ${id}`);
    return row;
  }

  all(): QuestRow[] {
    return this.db.all(this.db.qb.selectFrom("quests").selectAll().orderBy("created_at", "desc"));
  }

  ids(): string[] {
    return this.db.all(this.db.qb.selectFrom("quests").select("id").orderBy(sql`rowid`)).map((r) => r.id);
  }

  insert(q: NewQuest): void {
    this.db.run(
      this.db.qb.insertInto("quests").values({
        id: q.id,
        repo_id: q.repoId,
        title: q.title,
        prompt: q.prompt,
        branch: q.branch,
        pipeline: q.pipeline,
        created_at: q.at,
        updated_at: q.at,
      }),
    );
  }

  patch(id: string, set: QuestPatch): void {
    this.db.run(this.db.qb.updateTable("quests").set(set).where("id", "=", id));
  }
}
