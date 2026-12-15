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
  pipeline: string;
  at: number;
}

interface QuestPageInput {
  limit: number;
  after?: string | undefined;
  q?: string | undefined;
  repo?: string | undefined;
}

function prefixEnd(prefix: string): string | undefined {
  const points = [...prefix];
  while (points.length > 0) {
    const last = points.pop()?.codePointAt(0);
    if (last !== undefined && last < 0x10ffff) {
      const next = last === 0xd7ff ? 0xe000 : last + 1;
      return points.join("") + String.fromCodePoint(next);
    }
  }
  return undefined;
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

  page(input: QuestPageInput) {
    if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 200) throw new Error("invalid quest page limit");
    const rows = this.db.all(
      this.db.qb
        .selectFrom("quests")
        .select([
          "id",
          "repo_id",
          "title",
          "pipeline",
          "stage",
          "activity",
          "terminated",
          "completed",
          "needs_human",
          "needs_human_reason",
          "created_at",
          "started_at",
          "updated_at",
        ])
        .select((eb) =>
          eb
            .exists(eb.selectFrom("quest_steps").select("step_id").whereRef("quest_id", "=", "quests.id").where("status", "=", "halted"))
            .as("halted_step"),
        )
        .where("id", ">", input.after ?? "")
        .orderBy("id", "asc")
        .limit(input.limit + 1),
    );
    const examined = rows.length;
    const truncated = examined > input.limit;
    if (truncated) rows.pop();
    const next = truncated ? rows.at(-1)?.id : undefined;
    const needle = input.q?.toLowerCase();
    const items = rows.filter(
      (row) =>
        (input.repo === undefined || row.repo_id === input.repo) &&
        (needle === undefined || row.id.toLowerCase().includes(needle) || row.title.toLowerCase().includes(needle)),
    );
    return {
      items,
      ...(next === undefined ? {} : { next }),
      truncated,
      examined,
      scanLimit: input.limit + 1,
      searchMode: "candidate-window" as const,
    };
  }

  identities(prefix: string): string[] {
    if (prefix.length === 0) throw new Error("empty quest prefix");
    const exact = this.db.get(this.db.qb.selectFrom("quests").select("id").where("id", "=", prefix));
    if (exact !== undefined) return [exact.id];
    const end = prefixEnd(prefix);
    let query = this.db.qb.selectFrom("quests").select("id").where("id", ">=", prefix);
    if (end !== undefined) query = query.where("id", "<", end);
    return this.db.all(query.orderBy("id", "asc").limit(2)).map((row) => row.id);
  }

  insert(q: NewQuest): void {
    this.db.run(
      this.db.qb.insertInto("quests").values({
        id: q.id,
        repo_id: q.repoId,
        title: q.title,
        prompt: q.prompt,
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
