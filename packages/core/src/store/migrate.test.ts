import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { MIGRATIONS } from "../migrations.js";
import { migrate } from "./migrate.js";

test("applies every migration once and is idempotent", () => {
  const raw = new Database(":memory:", { strict: true });
  migrate(raw);
  migrate(raw);
  expect(raw.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM _migrations").get()?.n).toBe(MIGRATIONS.length);
  expect(raw.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE name = 'quest_labels'").get()).toBeDefined();
});
