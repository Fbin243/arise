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

test("action protocol defaults to 1 and accepts only 1 or 2", () => {
  const base = { run: "scripts/echo.py", with: { type: "object" }, outputs: { type: "object" } };
  expect(ActionFileSchema.parse(base).protocol).toBe(1);
  expect(ActionFileSchema.parse({ ...base, protocol: 2 }).protocol).toBe(2);
  expect(ActionFileSchema.safeParse({ ...base, protocol: 3 }).success).toBe(false);
});
