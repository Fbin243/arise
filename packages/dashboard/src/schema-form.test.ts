import { describe, expect, it } from "bun:test";
import { getPath, setPath, unsetPath } from "./json";
import { groupFields, schemaFields } from "./schema-form";

const schema = {
  type: "object",
  properties: {
    planMode: { type: "string", enum: ["auto", "grill"], default: "auto", description: "How to plan" },
    limits: {
      type: "object",
      properties: {
        concurrency: { type: "integer", default: 2 },
        stopOnError: { type: "boolean" },
      },
    },
    notify: { type: "array", items: { type: "string" } },
    custom: { type: "object", additionalProperties: true },
    tags: { type: ["string", "null"] },
  },
};

describe("schemaFields", () => {
  const fields = schemaFields(schema);
  const byKey = (key: string) => fields.find((f) => f.key === key);

  it("maps enums, numbers, booleans, lists and strings", () => {
    expect(byKey("planMode")).toMatchObject({ kind: "select", options: ["auto", "grill"], placeholder: "auto", hint: "How to plan" });
    expect(byKey("limits.concurrency")).toMatchObject({ kind: "number", placeholder: "2" });
    expect(byKey("limits.stopOnError")?.kind).toBe("bool");
    expect(byKey("notify")?.kind).toBe("list");
    expect(byKey("tags")?.kind).toBe("text");
  });

  it("flattens nested objects and falls back to json", () => {
    expect(byKey("limits.concurrency")?.label).toBe("concurrency");
    expect(byKey("custom")?.kind).toBe("json");
  });

  it("returns nothing for junk", () => {
    expect(schemaFields(null)).toEqual([]);
    expect(schemaFields("x")).toEqual([]);
  });

  it("groups by first path segment", () => {
    const groups = groupFields(fields).map(([name]) => name);
    expect(groups).toEqual(["general", "limits"]);
  });
});

describe("path helpers", () => {
  it("gets, sets and unsets nested values immutably", () => {
    const base = { a: { b: 1 }, c: 2 };
    expect(getPath(base, "a.b")).toBe(1);
    expect(getPath(base, "a.x.y")).toBeUndefined();
    const next = setPath(base, "a.d", 3);
    expect(next).toEqual({ a: { b: 1, d: 3 }, c: 2 });
    expect(base).toEqual({ a: { b: 1 }, c: 2 });
    expect(unsetPath(next, "a.d")).toEqual({ a: { b: 1 }, c: 2 });
    expect(unsetPath({ a: { b: 1 } }, "a.b")).toEqual({});
  });
});
