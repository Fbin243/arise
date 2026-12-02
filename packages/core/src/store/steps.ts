import { type Selectable, sql } from "kysely";
import type { Db } from "./db.js";
import type { QuestStepsTable, StepStatus } from "./schema.js";
import type { OutputProjection } from "../output-files.js";

export type QuestStepRow = Selectable<QuestStepsTable>;

export class StepsRepo {
  constructor(private readonly db: Db) {}

  list(questId: string): QuestStepRow[] {
    return this.db.all(this.db.qb.selectFrom("quest_steps").selectAll().where("quest_id", "=", questId).orderBy(sql`rowid`));
  }

  attempts(questId: string, stepId: string): number {
    const row = this.db.get(
      this.db.qb.selectFrom("quest_steps").select("attempts").where("quest_id", "=", questId).where("step_id", "=", stepId),
    );
    return row?.attempts ?? 0;
  }

  waitingQuestIds(): string[] {
    return this.db
      .all(this.db.qb.selectFrom("quest_steps").select("quest_id").distinct().where("status", "=", "wait"))
      .map((r) => r.quest_id);
  }

  set(questId: string, stepId: string, status: StepStatus, detail: string | null = null): void {
    this.project(questId, stepId, status, { detail, file: null, chars: null });
  }

  project(questId: string, stepId: string, status: StepStatus, output: OutputProjection): void {
    const now = Date.now();
    const running = status === "running";
    this.db.run(
      this.db.qb
        .insertInto("quest_steps")
        .values({
          quest_id: questId,
          step_id: stepId,
          status,
          attempts: running ? 1 : 0,
          detail: output.detail,
          output_file: output.file,
          output_chars: output.chars,
          updated_at: now,
          entered_at: running ? now : null,
        })
        .onConflict((oc) =>
          oc.columns(["quest_id", "step_id"]).doUpdateSet((eb) => ({
            status: eb.ref("excluded.status"),
            detail: eb.ref("excluded.detail"),
            output_file: eb.ref("excluded.output_file"),
            output_chars: eb.ref("excluded.output_chars"),
            attempts: sql`quest_steps.attempts + (CASE WHEN excluded.status = 'running' THEN 1 ELSE 0 END)`,
            updated_at: eb.ref("excluded.updated_at"),
            entered_at: sql`CASE WHEN excluded.status = 'running' THEN excluded.updated_at ELSE quest_steps.entered_at END`,
          })),
        ),
    );
  }
}
