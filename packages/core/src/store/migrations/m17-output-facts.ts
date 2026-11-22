import type { Database } from "bun:sqlite";

interface FactRow {
  quest_id: string;
  key: string;
  value: string;
}

const OUTPUT_FACTS: { key: string; step: string; field: string }[] = [
  { key: "plan.text", step: "plan", field: "text" },
  { key: "pr.number", step: "pr", field: "number" },
  { key: "pr.repo", step: "pr", field: "repo" },
];

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function moveOutputFacts(db: Database): void {
  const select = db.prepare<FactRow, [string]>("SELECT quest_id, key, value FROM quest_facts WHERE key = ?");
  const attempts = db.prepare<{ attempts: number }, [string, string]>(
    "SELECT attempts FROM quest_steps WHERE quest_id = ? AND step_id = ?",
  );
  const grouped = new Map<string, { questId: string; step: string; attempt: number; fields: Record<string, unknown> }>();
  const doomed: FactRow[] = [];
  for (const out of OUTPUT_FACTS) {
    for (const row of select.all(out.key)) {
      const id = `${row.quest_id}\u0000${out.step}`;
      const slot = grouped.get(id) ?? {
        questId: row.quest_id,
        step: out.step,
        attempt: attempts.get(row.quest_id, out.step)?.attempts ?? 0,
        fields: {},
      };
      slot.fields[out.field] = parseJson(row.value);
      grouped.set(id, slot);
      doomed.push(row);
    }
  }
  const insert = db.prepare("INSERT INTO step_outputs(quest_id, step_id, attempt, json) VALUES (?,?,?,?)");
  for (const g of grouped.values()) insert.run(g.questId, g.step, g.attempt, JSON.stringify(g.fields));
  const remove = db.prepare("DELETE FROM quest_facts WHERE quest_id = ? AND key = ?");
  for (const row of doomed) remove.run(row.quest_id, row.key);
}
