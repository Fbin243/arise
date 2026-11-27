import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import type { Db } from "./db.js";

export const COST_GROUPS = ["day", "bot", "model", "pipeline", "step"] as const;
export type CostGroup = (typeof COST_GROUPS)[number];

export interface NewCost {
  questId: string;
  agent: string;
  usd: number;
  tokens: number;
  model?: string;
  step?: string;
  sessionId?: string;
}

export interface CostGroupRow {
  key: string;
  usd: number;
  tokens: number;
  runs: number;
}

export interface CostDimensionRow {
  agent: string;
  model: string;
  label: string;
  usd: number;
  tokens: number;
}

export interface CostSessionRow {
  sessionId: string;
  questId: string;
  questTitle: string;
  repoId: string | null;
  pipeline: string;
  step: string | null;
  bot: string | null;
  model: string | null;
  runs: number;
  usd: number;
  tokens: number;
  firstAt: number;
  lastAt: number;
}

const GROUP_EXPR = {
  day: sql<string>`strftime('%Y-%m-%d', c.created_at / 1000, 'unixepoch', 'localtime')`,
  bot: sql<string>`c.agent`,
  model: sql<string>`COALESCE(c.model, 'unknown')`,
  pipeline: sql<string>`q.pipeline`,
  step: sql<string>`COALESCE(c.step, 'unknown')`,
};

export class CostsRepo {
  constructor(private readonly db: Db) {}

  add(c: NewCost): void {
    this.db.run(
      this.db.qb.insertInto("costs").values({
        id: randomUUID(),
        quest_id: c.questId,
        agent: c.agent,
        usd: c.usd,
        tokens: c.tokens,
        created_at: Date.now(),
        model: c.model ?? null,
        step: c.step ?? null,
        session_id: c.sessionId ?? null,
      }),
    );
  }

  list(
    questId: string,
  ): { agent: string; model: string | null; step: string | null; session_id: string | null; usd: number; tokens: number }[] {
    return this.db.all(
      this.db.qb
        .selectFrom("costs")
        .select(["agent", "model", "step", "session_id", "usd", "tokens"])
        .where("quest_id", "=", questId)
        .orderBy("created_at")
        .orderBy(sql`rowid`),
    );
  }

  ofQuest(questId: string): number {
    const row = this.db.get(
      this.db.qb.selectFrom("costs").select(sql<number>`COALESCE(SUM(usd), 0)`.as("s")).where("quest_id", "=", questId),
    );
    return row?.s ?? 0;
  }

  since(ts: number): number {
    const row = this.db.get(
      this.db.qb.selectFrom("costs").select(sql<number>`COALESCE(SUM(usd), 0)`.as("s")).where("created_at", ">=", ts),
    );
    return row?.s ?? 0;
  }

  sinceFor(questIds: string[], at: number): number {
    if (questIds.length === 0) return 0;
    const row = this.db.get(
      this.db.qb
        .selectFrom("costs")
        .select(sql<number>`COALESCE(SUM(usd), 0)`.as("s"))
        .where("quest_id", "in", questIds)
        .where("created_at", ">=", at),
    );
    return row?.s ?? 0;
  }

  byAgent(questId: string): { agent: string; usd: number; tokens: number; runs: number }[] {
    return this.db.all(
      this.db.qb
        .selectFrom("costs")
        .select(["agent", sql<number>`SUM(usd)`.as("usd"), sql<number>`SUM(tokens)`.as("tokens"), sql<number>`COUNT(*)`.as("runs")])
        .where("quest_id", "=", questId)
        .groupBy("agent"),
    );
  }

  byDimension(): CostDimensionRow[] {
    return this.db.all(
      this.db.qb
        .selectFrom("costs as c")
        .leftJoin("quest_labels as l", "l.quest_id", "c.quest_id")
        .select([
          "c.agent as agent",
          sql<string>`COALESCE(c.model, 'unknown')`.as("model"),
          sql<string>`COALESCE(l.key || '=' || l.value, '')`.as("label"),
          sql<number>`SUM(c.usd)`.as("usd"),
          sql<number>`SUM(c.tokens)`.as("tokens"),
        ])
        .groupBy(["c.agent", sql`COALESCE(c.model, 'unknown')`, sql`COALESCE(l.key || '=' || l.value, '')`])
        .orderBy("c.agent")
        .orderBy(sql`2`)
        .orderBy(sql`3`),
    );
  }

  sessionIds(questId: string): string[] {
    const rows = this.db.all(
      this.db.qb.selectFrom("costs").select("session_id").distinct().where("quest_id", "=", questId).where("session_id", "is not", null),
    );
    return rows.flatMap((r) => (r.session_id === null ? [] : [r.session_id]));
  }

  grouped(range: { from: number; to: number; groupBy: CostGroup; repoId: string | null }): CostGroupRow[] {
    const base = this.db.qb
      .selectFrom("costs as c")
      .innerJoin("quests as q", "q.id", "c.quest_id")
      .select([
        GROUP_EXPR[range.groupBy].as("key"),
        sql<number>`SUM(c.usd)`.as("usd"),
        sql<number>`SUM(c.tokens)`.as("tokens"),
        sql<number>`COUNT(*)`.as("runs"),
      ])
      .where("c.created_at", ">=", range.from)
      .where("c.created_at", "<=", range.to)
      .groupBy(sql`key`);
    const scoped = range.repoId === null ? base : base.where("q.repo_id", "=", range.repoId);
    return this.db.all(range.groupBy === "day" ? scoped.orderBy(sql`key`) : scoped.orderBy(sql`usd`, "desc"));
  }

  sessionRows(scope: { repoId: string | null; questId: string | null }): CostSessionRow[] {
    const base = this.db.qb
      .selectFrom("costs as c")
      .innerJoin("quests as q", "q.id", "c.quest_id")
      .select([
        "c.session_id as sessionId",
        "c.quest_id as questId",
        "q.title as questTitle",
        "q.repo_id as repoId",
        "q.pipeline as pipeline",
        sql<string | null>`MAX(c.step)`.as("step"),
        sql<string | null>`MAX(c.agent)`.as("bot"),
        sql<string | null>`MAX(c.model)`.as("model"),
        sql<number>`COUNT(*)`.as("runs"),
        sql<number>`SUM(c.usd)`.as("usd"),
        sql<number>`SUM(c.tokens)`.as("tokens"),
        sql<number>`MIN(c.created_at)`.as("firstAt"),
        sql<number>`MAX(c.created_at)`.as("lastAt"),
      ])
      .where("c.session_id", "is not", null)
      .groupBy("c.session_id");
    const byRepo = scope.repoId === null ? base : base.where("q.repo_id", "=", scope.repoId);
    const rows = this.db.all(scope.questId === null ? byRepo : byRepo.where("q.id", "=", scope.questId));
    return rows.flatMap((r) => (r.sessionId === null ? [] : [{ ...r, sessionId: r.sessionId }]));
  }
}
