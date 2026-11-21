import { expect, test } from "bun:test";
import { EventSchemaFile } from "./event.js";

test("event schemas wrap a JSON Schema object and a dotted key", () => {
  expect(EventSchemaFile.parse({ schema: { type: "object", properties: { id: { type: "string" } } }, key: "id" }).key).toBe("id");
  expect(EventSchemaFile.safeParse({ schema: { type: "string" } }).success).toBe(false);
});
