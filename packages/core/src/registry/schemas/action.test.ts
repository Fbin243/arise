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
