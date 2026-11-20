import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { moveControlFacts } from "./m16-control-facts.js";

test("moves control facts into step state rows and leaves business facts", () => {
  const db = new Database(":memory:");
  db.run("CREATE TABLE quest_facts (quest_id TEXT, key TEXT, value TEXT)");
  db.run(
    "CREATE TABLE step_state (quest_id TEXT, step_id TEXT, attempts INTEGER, loops INTEGER, waiting_since INTEGER, paused_until INTEGER, session_id TEXT, data_json TEXT)",
  );
  const facts: [string, unknown][] = [
    ["retry.build", 2],
    ["loops.check.fail", 2],
    ["loops.check.changes", 1],
    ["wait.ci.since", 500],
    ["session.plan", "s1"],
    ["pause", { reason: "quota", until: 900 }],
    ["rerun", true],
    ["jira.key", "T-1"],
  ];
  for (const [key, value] of facts) db.prepare("INSERT INTO quest_facts VALUES ('q', ?, ?)").run(key, JSON.stringify(value));
  moveControlFacts(db);
  const rows = db
    .query<{ step_id: string; attempts: number; loops: number; waiting_since: number | null; paused_until: number | null }, []>(
      "SELECT step_id, attempts, loops, waiting_since, paused_until FROM step_state ORDER BY step_id",
    )
    .all();
  const byStep = Object.fromEntries(rows.map((r) => [r.step_id, r]));
  expect(byStep["build"]?.attempts).toBe(2);
  expect(byStep["check"]?.loops).toBe(3);
  expect(byStep["ci"]?.waiting_since).toBe(500);
  expect(byStep["@quest"]?.paused_until).toBe(900);
  expect(db.query<{ key: string }, []>("SELECT key FROM quest_facts").all()).toEqual([{ key: "jira.key" }]);
});
