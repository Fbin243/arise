import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { readdirSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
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

function backup(raw: Database, version: number): string | undefined {
  const file = raw.query<{ file: string }, []>("PRAGMA database_list").get()?.file;
  if (!file) return undefined;
  const path = `${file}.bak-${String(version)}-${String(Date.now())}-${randomUUID()}`;
  raw.query("VACUUM INTO ?").run(path);
  const prefix = `${basename(file)}.bak-`;
  const backups = readdirSync(dirname(file))
    .filter((name) => name.startsWith(prefix) && /^-?\d+-\d+-[a-f0-9-]+$/.test(name.slice(prefix.length)))
    .filter((name) => join(dirname(file), name) !== path)
    .sort((a, b) => Number(b.match(/(\d+)-[a-f0-9-]{36}$/)?.[1]) - Number(a.match(/(\d+)-[a-f0-9-]{36}$/)?.[1]));
  for (const name of backups.slice(4)) unlinkSync(join(dirname(file), name));
  return path;
}

function initialize(raw: Database): void {
  const foreignKeys = raw.query<{ foreign_keys: number }, []>("PRAGMA foreign_keys").get()?.foreign_keys ?? 0;
  raw.run("PRAGMA foreign_keys = OFF");
  try {
    raw.transaction(() => {
      raw.run("CREATE TABLE _migrations (idx INTEGER PRIMARY KEY)");
      for (const [idx, migration] of MIGRATIONS.entries()) {
        execute(raw, migration);
        raw.prepare("INSERT INTO _migrations(idx) VALUES (?)").run(idx);
        if (needsForeignKeysOff(migration)) assertForeignKeys(raw, idx);
      }
      assertForeignKeys(raw, MIGRATIONS.length - 1);
    })();
  } finally {
    raw.run(foreignKeys === 1 ? "PRAGMA foreign_keys = ON" : "PRAGMA foreign_keys = OFF");
  }
}

export function migrate(raw: Database, onBackup?: (path: string) => void): void {
  const tables = raw.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  if (tables.length === 0) {
    initialize(raw);
    return;
  }
  const hasHistory = tables.some((table) => table.name === "_migrations");
  const done = new Set(
    hasHistory
      ? raw
          .query<{ idx: number }, []>("SELECT idx FROM _migrations")
          .all()
          .map((r) => r.idx)
      : [],
  );
  const version = Math.max(-1, ...done);
  const latest = MIGRATIONS.length - 1;
  if (version > latest) {
    throw new Error(`database is newer than this arise (schema ${String(version)} > ${String(latest)}); upgrade arise or restore a backup`);
  }
  if (tables.length > 0 && MIGRATIONS.some((_, idx) => !done.has(idx))) {
    const path = backup(raw, version);
    if (path !== undefined) onBackup?.(path);
  }
  raw.run("CREATE TABLE IF NOT EXISTS _migrations (idx INTEGER PRIMARY KEY)");
  MIGRATIONS.forEach((migration, idx) => {
    if (!done.has(idx)) apply(raw, migration, idx);
  });
}
