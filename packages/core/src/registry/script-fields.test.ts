import { expect, test } from "bun:test";
import { ScriptFieldsSchema, ScriptRefSchema, scriptFieldsOf } from "./script-fields.js";

test("applies defaults to script fields and expands a bare path", () => {
  expect(ScriptFieldsSchema.parse({ run: "a.sh" })).toEqual({ run: "a.sh", args: [], env: {}, timeoutSec: 300 });
  expect(ScriptFieldsSchema.safeParse({ run: "" }).success).toBe(false);
  expect(ScriptRefSchema.parse("b.sh")).toBe("b.sh");
  expect(scriptFieldsOf("b.sh")).toEqual({ run: "b.sh", args: [], env: {}, timeoutSec: 300 });
  const full = ScriptFieldsSchema.parse({ run: "c.sh", args: ["x"], timeoutSec: 5 });
  expect(scriptFieldsOf(full)).toBe(full);
});
