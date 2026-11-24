import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { CompiledQuery } from "kysely";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Db, openDb } from "./db.js";

test("opens a migrated database and runs typed queries", () => {
  const db = openDb(":memory:");
  expect(db.quickCheck()).toBe("ok");
  const insert = db.qb.insertInto("repos").values({ id: "r", path: "/p", name: "n", created_at: 1 });
  expect(db.run(insert)).toBe(1);
  expect(db.get(db.qb.selectFrom("repos").select("name"))?.name).toBe("n");
  expect(db.all(db.qb.selectFrom("repos").select("id"))).toEqual([{ id: "r" }]);
  expect(db.get(db.qb.selectFrom("repos").select("id").where("id", "=", "none"))).toBeUndefined();
  db.close();
});

test("binds booleans and nulls and rejects unsupported parameters", () => {
  const db = new Db(new Database(":memory:"));
  const query = (parameters: unknown[]) => ({ compile: () => CompiledQuery.raw("SELECT ? AS v", parameters) });
  expect(db.all<{ v: number }>(query([true]))).toEqual([{ v: 1 }]);
  expect(db.all<{ v: null }>(query([undefined]))).toEqual([{ v: null }]);
  expect(db.get<{ v: number }>(query([false]))).toEqual({ v: 0 });
  expect(() => db.all(query([{}]))).toThrow("unsupported SQL parameter");
});

test("closes the database when startup migration fails", () => {
  const directory = mkdtempSync(join(tmpdir(), "arise-db-"));
  const file = join(directory, "arise.db");
  try {
    const raw = new Database(file);
    raw.run("CREATE TABLE _migrations(idx INTEGER PRIMARY KEY)");
    raw.run("INSERT INTO _migrations(idx) VALUES (9999)");
    raw.close();
    expect(() => openDb(file)).toThrow("database is newer");
    const reopened = new Database(file);
    expect(reopened.query("PRAGMA journal_mode").get()).toEqual({ journal_mode: "delete" });
    reopened.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
