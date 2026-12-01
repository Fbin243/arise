import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCHEMA_INDEX } from "../schema-version.js";
import { checkDatabaseFile, consolidateDatabaseFile } from "./file-check.js";
import { Store } from "./index.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const path = mkdtempSync(join(tmpdir(), "arise-file-check-"));
  dirs.push(path);
  return path;
}

test("a migrated database file reports its schema index and integrity", () => {
  const file = join(tmp(), "arise.db");
  new Store(file).close();
  expect(checkDatabaseFile(file)).toEqual({ integrity: "ok", schemaIndex: SCHEMA_INDEX });
});

test("a database without migration history has schema index zero", () => {
  const file = join(tmp(), "plain.db");
  const raw = new Database(file);
  raw.run("CREATE TABLE t (a INTEGER)");
  raw.close();
  expect(checkDatabaseFile(file).schemaIndex).toBe(0);
  const empty = join(tmp(), "empty.db");
  const withTable = new Database(empty);
  withTable.run("CREATE TABLE _migrations (idx INTEGER PRIMARY KEY)");
  withTable.close();
  expect(checkDatabaseFile(empty)).toEqual({ integrity: "ok", schemaIndex: 0 });
});

test("a damaged file is reported instead of being trusted", () => {
  const file = join(tmp(), "arise.db");
  new Store(file).close();
  truncateSync(file, 5000);
  const damaged = (): string => {
    try {
      return checkDatabaseFile(file).integrity;
    } catch {
      return "unreadable";
    }
  };
  expect(damaged()).not.toBe("ok");
  const junk = join(tmp(), "junk.db");
  writeFileSync(junk, "this is not a database file at all");
  expect(() => checkDatabaseFile(junk)).toThrow();
});

test("consolidating folds the write-ahead log into a single file", () => {
  const file = join(tmp(), "wal.db");
  const raw = new Database(file);
  raw.run("PRAGMA journal_mode = WAL");
  raw.run("CREATE TABLE t (a TEXT)");
  raw.run("INSERT INTO t VALUES ('x')");
  raw.close();
  consolidateDatabaseFile(file);
  expect(existsSync(`${file}-wal`)).toBe(false);
  const again = new Database(file, { readonly: true });
  expect(again.query("SELECT a FROM t").get()).toEqual({ a: "x" });
  again.close();
});

test("a quick check reports the same state for a healthy file", () => {
  const file = join(tmp(), "arise.db");
  new Store(file).close();
  expect(checkDatabaseFile(file, "quick")).toEqual({ integrity: "ok", schemaIndex: SCHEMA_INDEX });
});
