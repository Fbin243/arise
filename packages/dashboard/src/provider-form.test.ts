import { expect, test } from "bun:test";
import { answerError, defaultAnswer, fieldVisible, methodKey, methodKinds, numericBound, safeWebUrl, visibleAnswer } from "./provider-form";

test("method identity includes kind and preserves legacy labels", () => {
  expect(methodKey({ kind: "oauth", id: "legacy", label: "Legacy" })).toBe("oauth:legacy");
  expect(Object.keys(methodKinds).sort()).toEqual(["command", "env", "external", "key", "oauth"]);
});

test("form defaults preserve false, zero, arrays and hidden values", () => {
  const fields = [
    { key: "flag", type: "boolean" as const, default: false },
    { key: "count", type: "integer" as const, default: 0 },
    { key: "scopes", type: "multiselect" as const, default: ["read"] },
    { key: "secret", type: "string" as const, hidden: true, default: "preset" },
    { key: "empty", type: "string" as const },
  ];
  expect(defaultAnswer(fields)).toEqual({ flag: false, count: 0, scopes: ["read"], secret: "preset" });
  expect(visibleAnswer(fields, defaultAnswer(fields))).toEqual({ flag: false, count: 0, scopes: ["read"], secret: "preset" });
  expect(fieldVisible({ key: "secret", type: "string", hidden: true }, {})).toBe(false);
});

test("conditional fields are displayed and submitted only when active", () => {
  const field = { key: "organization", type: "string" as const, when: [{ key: "mode", op: "eq" as const, value: "team" }] };
  expect(fieldVisible(field, { mode: "team" })).toBe(true);
  expect(fieldVisible(field, { mode: "personal" })).toBe(false);
  expect(fieldVisible({ ...field, when: [{ key: "mode", op: "neq", value: "team" }] }, { mode: "personal" })).toBe(true);
  expect(visibleAnswer([field], { mode: "personal", organization: "stale", unrelated: "drop" })).toEqual({});
  expect(visibleAnswer([{ key: "link", type: "external" }], { link: "drop" })).toEqual({});
});

test("validates required values, collection bounds and numeric values without rejecting false", () => {
  expect(answerError([{ key: "name", type: "string", required: true }], {})).toContain("required");
  expect(answerError([{ key: "flag", type: "boolean", required: true }], { flag: false })).toBeUndefined();
  expect(answerError([{ key: "scopes", type: "multiselect", minItems: 2 }], { scopes: ["read"] })).toContain("at least 2");
  expect(answerError([{ key: "scopes", type: "multiselect", maxItems: 1 }], { scopes: ["read", "write"] })).toContain("at most 1");
  expect(answerError([{ key: "count", type: "integer" }], { count: 1.5 })).toContain("integer");
  expect(answerError([{ key: "count", type: "number" }], { count: Number.NaN })).toContain("valid");
  expect(answerError([{ key: "count", type: "number" }], { count: 1.5 })).toBeUndefined();
});

test("only web URLs are clickable and only finite numeric bounds reach HTML", () => {
  expect(safeWebUrl("https://provider.test/login")).toBe("https://provider.test/login");
  expect(safeWebUrl("http://localhost/callback")).toBe("http://localhost/callback");
  for (const value of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "invalid", undefined]) expect(safeWebUrl(value)).toBeUndefined();
  expect(numericBound(4)).toBe(4);
  for (const value of ["Infinity", "-Infinity", "NaN", undefined] as const) expect(numericBound(value)).toBeUndefined();
});
