import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MIGRATIONS } from "../migrations.js";
import { migrate } from "./migrate.js";
import { CATALOGS_SQL } from "./migrations/m24-catalogs.js";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function fixture(): { raw: Database; file: string; directory: string } {
  const directory = mkdtempSync(join(tmpdir(), "arise-migrate-"));
  directories.push(directory);
  const file = join(directory, "arise.db");
  return { raw: new Database(file), file, directory };
}

const previousVersion = MIGRATIONS.indexOf(CATALOGS_SQL) - 1;

function previousDatabase(raw: Database): void {
  raw.run("CREATE TABLE _migrations (idx INTEGER PRIMARY KEY)");
  for (const [idx, migration] of MIGRATIONS.entries()) {
    if (migration === CATALOGS_SQL) break;
    if (typeof migration === "string") raw.run(migration);
    else if ("run" in migration) migration.run(raw);
    else raw.run(migration.sql);
    raw.query("INSERT INTO _migrations VALUES (?)").run(idx);
  }
  raw.run("CREATE TABLE messages (id TEXT PRIMARY KEY)");
}

test("applies every migration once and is idempotent", () => {
  const raw = new Database(":memory:", { strict: true });
  migrate(raw);
  migrate(raw);
  expect(raw.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM _migrations").get()?.n).toBe(MIGRATIONS.length);
  expect(raw.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE name = 'quest_labels'").get()).toBeDefined();
  raw.close();
});

test("refuses a newer schema without modifying it or creating backups", () => {
  const { raw, directory } = fixture();
  migrate(raw);
  raw.query("INSERT INTO _migrations(idx) VALUES (?)").run(MIGRATIONS.length);
  expect(() => migrate(raw)).toThrow(
    `database is newer than this arise (schema ${String(MIGRATIONS.length)} > ${String(MIGRATIONS.length - 1)}); upgrade arise or restore a backup`,
  );
  expect(raw.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM _migrations").get()?.n).toBe(MIGRATIONS.length + 1);
  expect(readdirSync(directory).filter((name) => name.includes(".bak-"))).toEqual([]);
  raw.close();
});

test("backs up committed WAL data and the old schema before migrating, then skips current databases", () => {
  const { raw, file, directory } = fixture();
  previousDatabase(raw);
  raw.run("PRAGMA journal_mode = WAL");
  raw.run("PRAGMA wal_autocheckpoint = 0");
  raw.run("INSERT INTO repos(id, path, name, created_at) VALUES ('r', '/r', 'retained', 1)");
  const paths: string[] = [];
  migrate(raw, (path) => paths.push(path));
  expect(paths).toHaveLength(1);
  expect(paths[0]?.startsWith(`${realpathSync(file)}.bak-${String(previousVersion)}-`)).toBe(true);
  const saved = new Database(paths[0] ?? "", { readonly: true });
  expect(saved.query<{ name: string }, []>("SELECT name FROM repos").get()?.name).toBe("retained");
  expect(saved.query<{ n: number }, []>("SELECT MAX(idx) AS n FROM _migrations").get()?.n).toBe(previousVersion);
  expect(saved.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
  expect(saved.query("SELECT name FROM sqlite_master WHERE name = 'messages'").get()).not.toBeNull();
  expect(saved.query("SELECT name FROM sqlite_master WHERE name = 'catalogs'").get()).toBeNull();
  saved.close();
  migrate(raw);
  expect(readdirSync(directory).filter((name) => name.includes(".bak-"))).toHaveLength(1);
  expect(raw.query("SELECT name FROM sqlite_master WHERE name = 'messages'").get()).not.toBeNull();
  expect(raw.query("SELECT name FROM sqlite_master WHERE name = 'catalogs'").get()).not.toBeNull();
  raw.close();
});

test("skips fresh files and empty existing files", () => {
  const { raw, directory } = fixture();
  const paths: string[] = [];
  migrate(raw, (path) => paths.push(path));
  expect(paths).toEqual([]);
  expect(readdirSync(directory)).toEqual(["arise.db"]);
  raw.close();
});

test("backs up non-empty databases without migration history and bounds retention to five", () => {
  const { raw, directory } = fixture();
  raw.run("CREATE TABLE retained(value TEXT)");
  for (let n = 0; n < 7; n++) {
    writeFileSync(join(directory, `arise.db.bak--1-${String(n)}-00000000-0000-0000-0000-000000000000`), "");
  }
  writeFileSync(join(directory, "arise.db.bak-not-managed"), "keep");
  migrate(raw);
  expect(readdirSync(directory).filter((name) => name.includes(".bak--1-"))).toHaveLength(5);
  expect(readdirSync(directory)).toContain("arise.db.bak-not-managed");
  raw.close();
});

test("does not apply pending migrations if a consistent backup cannot be created", () => {
  const { raw } = fixture();
  previousDatabase(raw);
  raw.run("BEGIN");
  expect(() => migrate(raw)).toThrow();
  expect(raw.query<{ n: number }, []>("SELECT MAX(idx) AS n FROM _migrations").get()?.n).toBe(previousVersion);
  raw.run("ROLLBACK");
  raw.close();
});
