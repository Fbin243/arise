import type { Db } from "./db.js";

export class AgentSessionsRepo {
  constructor(private readonly db: Db) {}

  bind(sessionId: string, runtime: string, questId: string): void {
    this.db.run(
      this.db.qb
        .insertInto("agent_sessions")
        .values({ session_id: sessionId, runtime, quest_id: questId, created_at: Date.now() })
        .onConflict((oc) => oc.column("session_id").doUpdateSet({ runtime, quest_id: questId })),
    );
  }

  runtimeOf(sessionId: string): string | undefined {
    return this.db.get(this.db.qb.selectFrom("agent_sessions").select("runtime").where("session_id", "=", sessionId))?.runtime;
  }

  owns(sessionId: string, questId: string): boolean {
    return (
      this.db.get(
        this.db.qb
          .selectFrom("agent_sessions")
          .select("session_id")
          .where("session_id", "=", sessionId)
          .where("quest_id", "=", questId)
          .limit(1),
      ) !== undefined
    );
  }

  ofQuest(questId: string): { sessionId: string; runtime: string }[] {
    return this.db
      .all(this.db.qb.selectFrom("agent_sessions").select(["session_id", "runtime"]).where("quest_id", "=", questId).orderBy("created_at"))
      .map((r) => ({ sessionId: r.session_id, runtime: r.runtime }));
  }
}
