import type { Db } from "./db.js";
import { parseJson } from "./json.js";
import { isReservedFactKey } from "./reserved-keys.js";
import type { OutputsRepo } from "./outputs.js";

interface OutputKey {
  step: string;
  field: string;
}

function split(key: string): OutputKey | undefined {
  const dot = key.indexOf(".");
  return dot > 0 && dot < key.length - 1 ? { step: key.slice(0, dot), field: key.slice(dot + 1) } : undefined;
}

export class FactsRepo {
  private readonly outputKeys: ReadonlySet<string>;

  constructor(
    private readonly db: Db,
    private readonly outputs: OutputsRepo,
    outputKeys: readonly string[] = [],
  ) {
    this.outputKeys = new Set(outputKeys);
  }

  private business(questId: string, key: string): unknown {
    const row = this.db.get(this.db.qb.selectFrom("quest_facts").select("value").where("quest_id", "=", questId).where("key", "=", key));
    return row === undefined ? undefined : parseJson(row.value);
  }

  private attempt(questId: string, stepId: string): number {
    const row = this.db.get(
      this.db.qb.selectFrom("quest_steps").select("attempts").where("quest_id", "=", questId).where("step_id", "=", stepId),
    );
    return row?.attempts ?? 0;
  }

  get(questId: string, key: string): unknown {
    const own = this.business(questId, key);
    if (own !== undefined) return own;
    const out = split(key);
    return out === undefined ? undefined : this.outputs.field(questId, out.step, out.field);
  }

  all(questId: string): Record<string, unknown> {
    const rows = this.db.all(this.db.qb.selectFrom("quest_facts").select(["key", "value"]).where("quest_id", "=", questId));
    const merged: Record<string, unknown> = Object.fromEntries(rows.map((r) => [r.key, parseJson(r.value)]));
    for (const [step, fields] of Object.entries(this.outputs.all(questId))) {
      for (const [field, value] of Object.entries(fields)) {
        const key = `${step}.${field}`;
        if (this.outputKeys.has(key)) merged[key] = value;
      }
    }
    return Object.fromEntries(Object.entries(merged).sort(([a], [b]) => (a < b ? -1 : 1)));
  }

  set(questId: string, key: string, value: unknown): void {
    if (isReservedFactKey(key)) throw new Error(`fact "${key}" is reserved for engine state`);
    const out = this.outputKeys.has(key) ? split(key) : undefined;
    if (out !== undefined) {
      this.outputs.set(questId, out.step, { attempt: this.attempt(questId, out.step), field: out.field, value });
      return;
    }
    const text = JSON.stringify(value ?? null);
    const now = Date.now();
    this.db.run(
      this.db.qb
        .insertInto("quest_facts")
        .values({ quest_id: questId, key, value: text, updated_at: now })
        .onConflict((oc) => oc.columns(["quest_id", "key"]).doUpdateSet({ value: text, updated_at: now })),
    );
  }

  remove(questId: string, key: string): void {
    this.db.run(this.db.qb.deleteFrom("quest_facts").where("quest_id", "=", questId).where("key", "=", key));
    const out = split(key);
    if (out !== undefined) this.outputs.unset(questId, out.step, out.field);
  }
}
