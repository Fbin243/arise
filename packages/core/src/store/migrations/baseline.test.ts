import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { BASELINE, cdcTrigger } from "./baseline.js";

test("builds change-capture triggers for a table", () => {
  const sql = cdcTrigger("quests", "update", "id");
  expect(sql).toContain("CREATE TRIGGER cdc_quests_update AFTER UPDATE ON quests");
  expect(sql).toContain("NEW.id");
});

test("the baseline migrations are plain sql that build the first schema", () => {
  const raw = new Database(":memory:");
  for (const migration of BASELINE) {
    if (typeof migration !== "string") throw new Error("baseline migrations are plain sql");
    raw.run(migration);
  }
  expect(raw.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE name = 'quests'").get()?.name).toBe("quests");
});
