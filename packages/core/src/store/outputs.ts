import type { Db } from "./db.js";
import { recordFromText } from "./json.js";

export class OutputsRepo {
  constructor(private readonly db: Db) {}

  all(questId: string): Record<string, Record<string, unknown>> {
    const rows = this.db.all(
      this.db.qb.selectFrom("step_outputs").selectAll().where("quest_id", "=", questId).orderBy("step_id").orderBy("attempt"),
    );
    const out: Record<string, Record<string, unknown>> = {};
    for (const r of rows) out[r.step_id] = { ...(r.snapshot === 1 ? {} : out[r.step_id]), ...recordFromText(r.json) };
    return out;
  }

  field(questId: string, stepId: string, field: string): unknown {
    return this.all(questId)[stepId]?.[field];
  }

  private at(questId: string, stepId: string, attempt: number): Record<string, unknown> {
    const row = this.db.get(
      this.db.qb
        .selectFrom("step_outputs")
        .select("json")
        .where("quest_id", "=", questId)
        .where("step_id", "=", stepId)
        .where("attempt", "=", attempt),
    );
    return recordFromText(row?.json);
  }

  set(questId: string, stepId: string, entry: { attempt: number; field: string; value: unknown }): void {
    const json = JSON.stringify({ ...this.at(questId, stepId, entry.attempt), [entry.field]: entry.value ?? null });
    this.db.run(
      this.db.qb
        .insertInto("step_outputs")
        .values({ quest_id: questId, step_id: stepId, attempt: entry.attempt, json })
        .onConflict((oc) => oc.columns(["quest_id", "step_id", "attempt"]).doUpdateSet({ json })),
    );
  }

  setAll(questId: string, stepId: string, attempt: number, values: Record<string, unknown>): void {
    for (const [field, value] of Object.entries(values)) this.set(questId, stepId, { attempt, field, value });
  }

  snapshot(questId: string, stepId: string, attempt: number, values: Record<string, unknown>): void {
    const json = JSON.stringify(values);
    this.db.run(
      this.db.qb
        .insertInto("step_outputs")
        .values({ quest_id: questId, step_id: stepId, attempt, json, snapshot: 1 })
        .onConflict((oc) => oc.columns(["quest_id", "step_id", "attempt"]).doUpdateSet({ json, snapshot: 1 })),
    );
  }

  unset(questId: string, stepId: string, field: string): void {
    const rows = this.db.all(
      this.db.qb.selectFrom("step_outputs").select(["attempt", "json"]).where("quest_id", "=", questId).where("step_id", "=", stepId),
    );
    for (const r of rows) {
      const current = recordFromText(r.json);
      if (!(field in current)) continue;
      const rest = Object.fromEntries(Object.entries(current).filter(([k]) => k !== field));
      this.db.run(
        this.db.qb
          .updateTable("step_outputs")
          .set({ json: JSON.stringify(rest) })
          .where("quest_id", "=", questId)
          .where("step_id", "=", stepId)
          .where("attempt", "=", r.attempt),
      );
    }
  }
}
