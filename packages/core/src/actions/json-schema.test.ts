import { expect, test } from "bun:test";
import { jsonSchema } from "./json-schema.js";

test("validates nested JSON Schema constraints without coercing values", () => {
  const schema = jsonSchema({
    type: "object",
    properties: { count: { type: "integer", minimum: 1 }, items: { type: "array", items: { type: "string", enum: ["a", "b"] } } },
    required: ["count"],
    additionalProperties: false,
  });
  expect(schema.parse({ count: 2, items: ["a"] })).toEqual({ count: 2, items: ["a"] });
  expect(schema.safeParse({ count: "2" }).success).toBe(false);
  expect(schema.safeParse({ count: 0, items: ["c"], extra: true }).success).toBe(false);
  expect(schema.safeParse({}).success).toBe(false);
  expect(() => jsonSchema({ type: "string" })).toThrow("type: object");
  expect(() => jsonSchema({ type: "object", properties: { count: { type: "invented" } } })).toThrow();
});
