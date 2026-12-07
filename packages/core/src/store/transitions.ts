import type { Selectable } from "kysely";
import type { Db } from "./db.js";
import type { StepStateName, StepTransitionsTable } from "./schema.js";

export interface TransitionRow {
  id: number;
  questId: string;
  stepId: string;
  from: StepStateName;
  to: StepStateName;
  event: string;
  at: number;
}

export interface NewTransition {
  questId: string;
  stepId: string;
  from: StepStateName;
  to: StepStateName;
  event: string;
  at: number;
}

function toRow(r: Selectable<StepTransitionsTable>): TransitionRow {
  return { id: r.id, questId: r.quest_id, stepId: r.step_id, from: r.from, to: r.to, event: r.event, at: r.at };
}

export class TransitionsRepo {
  constructor(private readonly db: Db) {}

  add(t: NewTransition): void {
    this.db.run(
      this.db.qb
        .insertInto("step_transitions")
        .values({ quest_id: t.questId, step_id: t.stepId, from: t.from, to: t.to, event: t.event, at: t.at }),
    );
  }

  since(afterId: number, limit = 500): TransitionRow[] {
    return this.db
      .all(this.db.qb.selectFrom("step_transitions").selectAll().where("id", ">", afterId).orderBy("id").limit(limit))
      .map(toRow);
  }

  latest(): number {
    return (
      this.db.get(this.db.qb.selectFrom("step_transitions").select((eb) => eb.fn.coalesce(eb.fn.max("id"), eb.lit(0)).as("id")))?.id ?? 0
    );
  }

  list(questId: string): TransitionRow[] {
    return this.db.all(this.db.qb.selectFrom("step_transitions").selectAll().where("quest_id", "=", questId).orderBy("id")).map(toRow);
  }

  recent(questId: string, limit: number): TransitionRow[] {
    return this.db
      .all(this.db.qb.selectFrom("step_transitions").selectAll().where("quest_id", "=", questId).orderBy("id", "desc").limit(limit))
      .reverse()
      .map(toRow);
  }
}
