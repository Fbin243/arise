import type { Database } from "bun:sqlite";
import { MIGRATIONS } from "../migrations.js";
import type { Migration } from "./migrations/types.js";

function execute(raw: Database, migration: Migration): void {
  if (typeof migration === "string") raw.run(migration);
  else if ("run" in migration) migration.run(raw);
  else raw.run(migration.sql);
}

function needsForeignKeysOff(migration: Migration): boolean {
  return typeof migration !== "string" && "foreignKeys" in migration;
}

function assertForeignKeys(raw: Database, idx: number): void {
  const broken = raw.query<Record<string, unknown>, []>("PRAGMA foreign_key_check").all();
  if (broken.length > 0) throw new Error(`migration ${String(idx)} left ${String(broken.length)} foreign key violation(s)`);
}

function apply(raw: Database, migration: Migration, idx: number): void {
  const guarded = needsForeignKeysOff(migration);
  if (guarded) raw.run("PRAGMA foreign_keys = OFF");
  try {
    raw.transaction(() => {
      execute(raw, migration);
      raw.prepare("INSERT INTO _migrations(idx) VALUES (?)").run(idx);
      if (guarded) assertForeignKeys(raw, idx);
    })();
  } finally {
    if (guarded) raw.run("PRAGMA foreign_keys = ON");
  }
}

export function migrate(raw: Database): void {
  raw.run("CREATE TABLE IF NOT EXISTS _migrations (idx INTEGER PRIMARY KEY)");
  const done = new Set(
    raw
      .query<{ idx: number }, []>("SELECT idx FROM _migrations")
      .all()
      .map((r) => r.idx),
  );
  MIGRATIONS.forEach((migration, idx) => {
    if (!done.has(idx)) apply(raw, migration, idx);
  });
}
