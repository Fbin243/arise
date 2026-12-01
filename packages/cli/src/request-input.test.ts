import { expect, test } from "bun:test";
import { requestInput } from "./request-input.js";

test("request input preserves nested JSON, falsy values and own string-map keys", () => {
  const maps: Record<string, string> = JSON.parse('{"__proto__":"literal","constructor":"","prototype":"值","a/b?":"x=y"}');
  const value = {
    text: "task",
    source: "fixture",
    labels: maps,
    headers: maps,
    query: maps,
    facts: { nested: [{ values: [false, 0, "", null] }], empty: {} },
    body: [null, false, { value: "雪" }],
    mode: "autonomous",
  };
  const parsed = requestInput(value);
  expect(JSON.parse(JSON.stringify(parsed))).toEqual(value);
  for (const name of ["labels", "headers", "query"] as const) {
    expect(Object.hasOwn(parsed[name] ?? {}, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(parsed[name])).toBe(Object.prototype);
  }
});

test.each([null, false, 0, "", [], {}].map((body) => ({ body })))("request input retains explicit body %j", ({ body }) => {
  expect(requestInput({ text: "task", body })).toEqual({ text: "task", source: "cli", body });
});

test.each([
  { labels: { nested: {} } },
  { headers: { values: ["one"] } },
  { query: { count: 1 } },
  { labels: [] },
  { facts: [] },
  { facts: null },
  { mode: "automatic" },
  { confirm: true },
])("request input rejects invalid nested or unknown fields %j", (extra) => {
  expect(() => requestInput({ text: "task", ...extra })).toThrow();
});
