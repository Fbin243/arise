import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { MIGRATIONS } from "../../migrations.js";
import { migrate } from "../migrate.js";
import { DROP_DEAD_TABLES_SQL } from "./m23-drop-dead-tables.js";

function previousDatabase(): Database {
  const db = new Database(":memory:");
  db.run("CREATE TABLE _migrations (idx INTEGER PRIMARY KEY)");
  for (const [idx, migration] of MIGRATIONS.entries()) {
    if (migration === DROP_DEAD_TABLES_SQL) break;
    if (typeof migration === "string") db.run(migration);
    else if ("run" in migration) migration.run(db);
    else db.run(migration.sql);
    db.query("INSERT INTO _migrations VALUES (?)").run(idx);
  }
  db.run("PRAGMA foreign_keys = ON");
  return db;
}

function deadObjects(db: Database): { name: string }[] {
  return db
    .query<{ name: string }, []>(
      "SELECT name FROM sqlite_master WHERE name IN ('prs', 'verify_runs', 'messages') OR tbl_name IN ('prs', 'verify_runs', 'messages')",
    )
    .all();
}

test("upgrading removes populated dead tables, their triggers and only their change notices", () => {
  using db = previousDatabase();
  db.run(`
INSERT INTO repos (id, path, name, created_at) VALUES ('r', '/repo', 'repo', 1);
INSERT INTO quests (id, repo_id, title, prompt, created_at, updated_at) VALUES ('q', 'r', 'title', 'prompt', 1, 1);
INSERT INTO quest_steps (quest_id, step_id, status, attempts, detail, updated_at) VALUES ('q', 'step', 'success', 1, 'kept', 1);
INSERT INTO prs (quest_id, number, url, updated_at) VALUES ('q', 1, 'https://example.com/1', 1);
INSERT INTO verify_runs (id, quest_id, ok, summary, created_at) VALUES ('v', 'q', 1, 'ok', 1);
INSERT INTO messages (id, quest_id, target, body, idem_key, created_at) VALUES ('m', 'q', 'target', 'body', 'key', 1);
`);
  expect(deadObjects(db).map((row) => row.name)).toEqual(
    expect.arrayContaining([
      "prs",
      "verify_runs",
      "messages",
      "cdc_prs_insert",
      "cdc_prs_update",
      "cdc_verify_runs_insert",
      "cdc_verify_runs_update",
      "cdc_messages_insert",
      "cdc_messages_update",
    ]),
  );
  expect(db.query("SELECT * FROM change_log WHERE entity IN ('prs', 'verify_runs', 'messages')").all()).toHaveLength(3);
  const preservedTables = ["repos", "quests", "quest_steps"];
  const preservedQueries = preservedTables.map((table) => {
    const columns = db.query<{ name: string }, []>(`PRAGMA table_info(${table})`).all();
    return `SELECT ${columns.map(({ name }) => `"${name}"`).join(", ")} FROM ${table}`;
  });
  const before = preservedQueries.map((query) => db.query(query).all());
  const notices = db.query("SELECT * FROM change_log WHERE entity NOT IN ('prs', 'verify_runs', 'messages')").all();

  migrate(db);

  expect(deadObjects(db)).toEqual([]);
  expect(db.query("SELECT * FROM change_log").all()).toEqual(notices);
  expect(preservedQueries.map((query) => db.query(query).all())).toEqual(before);
  expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.query("SELECT idx FROM _migrations ORDER BY idx").all()).toHaveLength(MIGRATIONS.length);
  db.run("UPDATE quests SET title = 'updated' WHERE id = 'q'");
  expect(db.query("SELECT * FROM change_log WHERE entity = 'quests' AND op = 'update'").all()).toHaveLength(1);
});

test("fresh databases omit dead tables and repeated migration is safe", () => {
  using db = new Database(":memory:");
  migrate(db);
  const schema = db.query("SELECT * FROM sqlite_master ORDER BY name").all();
  migrate(db);
  db.run(DROP_DEAD_TABLES_SQL);
  expect(deadObjects(db)).toEqual([]);
  expect(db.query("SELECT * FROM sqlite_master ORDER BY name").all()).toEqual(schema);
  expect(db.query("SELECT idx FROM _migrations").all()).toHaveLength(MIGRATIONS.length);
});
