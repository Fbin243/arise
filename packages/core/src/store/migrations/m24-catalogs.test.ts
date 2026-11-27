import { expect, test } from "bun:test";
import { CATALOGS_SQL } from "./m24-catalogs.js";

test("creates a keyed catalog snapshot table", () => {
  expect(CATALOGS_SQL).toContain("CREATE TABLE catalogs");
  expect(CATALOGS_SQL).toContain("id TEXT PRIMARY KEY");
});
