import { expect, test } from "bun:test";
import { WAIT_BINDINGS_SQL } from "./m21-wait-bindings.js";

test("wait migration adds bindings and candidates without replacing durable state", () => {
  expect(WAIT_BINDINGS_SQL).toContain("CREATE TABLE wait_bindings");
  expect(WAIT_BINDINGS_SQL).toContain("ALTER TABLE triggers ADD COLUMN wait_token");
  expect(WAIT_BINDINGS_SQL).toContain("ON DELETE CASCADE");
  expect(WAIT_BINDINGS_SQL).not.toContain("DROP TABLE");
});
