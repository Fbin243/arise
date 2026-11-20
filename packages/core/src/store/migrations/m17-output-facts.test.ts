import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { moveOutputFacts } from "./m17-output-facts.js";

test("moves plan and pr facts into step outputs using the recorded attempt", () => {
  const db = new Database(":memory:");
  db.run("CREATE TABLE quest_facts (quest_id TEXT, key TEXT, value TEXT)");
  db.run("CREATE TABLE quest_steps (quest_id TEXT, step_id TEXT, attempts INTEGER)");
  db.run("CREATE TABLE step_outputs (quest_id TEXT, step_id TEXT, attempt INTEGER, json TEXT)");
  db.run("INSERT INTO quest_steps VALUES ('q', 'pr', 2)");
  db.run(
    `INSERT INTO quest_facts VALUES ('q', 'plan.text', '"the plan"'), ('q', 'pr.number', '7'), ('q', 'pr.repo', 'not json'), ('q', 'other', '1')`,
  );
  moveOutputFacts(db);
  const rows = db
    .query<{ step_id: string; attempt: number; json: string }, []>("SELECT step_id, attempt, json FROM step_outputs ORDER BY step_id")
    .all();
  expect(rows).toEqual([
    { step_id: "plan", attempt: 0, json: '{"text":"the plan"}' },
    { step_id: "pr", attempt: 2, json: '{"number":7,"repo":null}' },
  ]);
  expect(db.query<{ key: string }, []>("SELECT key FROM quest_facts").all()).toEqual([{ key: "other" }]);
});
