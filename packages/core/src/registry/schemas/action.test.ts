import { expect, test } from "bun:test";
import { ACTION_ID, ActionFileSchema, schemaProblem } from "./action.js";

test("file-declared actions require object JSON Schemas and a namespaced id", () => {
  expect(ACTION_ID.test("demo.echo")).toBe(true);
  expect(
    ActionFileSchema.parse({
      run: "scripts/echo.py",
      with: { type: "object", properties: {} },
      outputs: { type: "object", properties: {} },
    }).run,
  ).toBe("scripts/echo.py");
  expect(schemaProblem({ type: "string" })).toContain("type: object");
});

test("an action file rejects a protocol key", () => {
  const base = { run: "scripts/echo.py", with: { type: "object" }, outputs: { type: "object" } };
  expect(ActionFileSchema.safeParse(base).success).toBe(true);
  expect(ActionFileSchema.safeParse({ ...base, protocol: 2 }).success).toBe(false);
});
