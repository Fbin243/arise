import { expect, test } from "bun:test";
import { z } from "zod";
import { jsonSchema } from "../actions/json-schema.js";
import { optionProblems } from "./options-validation.js";

test("static validation defers only unresolved leaves without changing the schema", () => {
  const schema = z
    .object({
      count: z.number().int().positive(),
      enabled: z.boolean(),
      nested: z.object({ name: z.string(), mode: z.literal("safe") }).strict(),
      list: z.array(z.number()),
    })
    .strict();
  const value = { count: "{{ input.count }}", enabled: "{{ input.enabled }}", nested: "{{ input.object }}", list: ["{{ input.n }}"] };
  expect(optionProblems(schema, value, true)).toEqual([]);
  expect(optionProblems(schema, value).length).toBeGreaterThan(0);
  const problems = optionProblems(
    schema,
    { ...value, count: -1, nested: { name: "{{ input.name }}", mode: "unsafe", typo: true }, typo: 1 },
    true,
  );
  expect(problems.join()).toContain("count");
  expect(problems.join()).toContain("nested.mode");
  expect(problems.join()).toContain("nested.typo");
  expect(problems.join()).toContain("typo");
  expect(optionProblems(schema, { ...value, enabled: undefined }, true).join()).toContain("enabled");
  expect(optionProblems(schema, { ...value, count: "prefix {{ input.count }}" }, true).join()).toContain("count");
  expect(optionProblems(undefined, {}, true)).toEqual([]);
});

test("union branches retain static failures and exact placeholders can resolve to objects", () => {
  const schema = z.object({ choice: z.union([z.object({ a: z.number() }).strict(), z.object({ b: z.boolean() }).strict()]) });
  expect(optionProblems(schema, { choice: "{{ input.object }}" }, true)).toEqual([]);
  expect(optionProblems(schema, { choice: { a: "{{ input.n }}" } }, true)).toEqual([]);
  expect(optionProblems(schema, { choice: { a: false } }, true).length).toBeGreaterThan(0);
});

test("manifest validation retains required fields and extra keys beside typed placeholders", () => {
  const schema = jsonSchema({
    type: "object",
    required: ["count", "name"],
    additionalProperties: false,
    properties: { count: { type: "number", minimum: 1 }, name: { type: "string" } },
  });
  expect(optionProblems(schema, { count: "{{ input.n }}", name: "ok" }, true)).toEqual([]);
  expect(optionProblems(schema, { count: "{{ input.n }}", typo: true }, true).join()).toContain("name");
  expect(optionProblems(schema, { count: "{{ input.n }}", name: "ok", typo: true }, true).join()).toContain("typo");
  expect(optionProblems(schema, { count: "{{ input.n }}", name: "ok", typo: "{{ input.extra }}" }, true).join()).toContain("typo");
  expect(optionProblems(schema, { count: 0, name: "{{ input.name }}" }, true).join()).toContain("count");
  expect(optionProblems(schema, { count: "prefix {{ input.n }}", name: "ok" }, true).join()).toContain("count");
});

test("manifest union alternatives defer leaves but keep incompatible static values", () => {
  const schema = jsonSchema({
    type: "object",
    properties: { choice: { anyOf: [{ type: "number", minimum: 1 }, { type: "boolean" }] } },
  });
  expect(optionProblems(schema, { choice: "{{ input.choice }}" }, true)).toEqual([]);
  expect(optionProblems(schema, { choice: "wrong" }, true).length).toBeGreaterThan(0);
  expect(optionProblems(schema, { choice: -1 }, true).length).toBeGreaterThan(0);
  const nested = jsonSchema({
    type: "object",
    properties: {
      choice: {
        oneOf: [
          { type: "object", required: ["a"], properties: { a: { type: "number" } }, additionalProperties: false },
          { type: "object", required: ["b"], properties: { b: { type: "boolean" } }, additionalProperties: false },
        ],
      },
    },
  });
  expect(optionProblems(nested, { choice: { a: "{{ input.n }}" } }, true)).toEqual([]);
  expect(optionProblems(nested, { choice: { a: false } }, true).length).toBeGreaterThan(0);
});
