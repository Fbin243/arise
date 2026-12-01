import { expect, test } from "bun:test";
import { MIGRATIONS } from "./migrations.js";
import { SCHEMA_INDEX } from "./schema-version.js";

test("the schema index counts the append-only migrations", () => {
  expect(SCHEMA_INDEX).toBe(MIGRATIONS.length);
  expect(SCHEMA_INDEX).toBeGreaterThan(0);
});
