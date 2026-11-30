import { expect, test } from "bun:test";
import type { GuardrailItem } from "./api";
import { filterGuardrails, guardrailKey, guardrailStatus, guardrailText, isEditable } from "./guardrails-model";

function item(over: Partial<GuardrailItem>): GuardrailItem {
  return { id: "g", origin: "user", path: "/p", shadowedBy: null, enabled: true, on: ["afterAgent"], run: "scripts/g.py", description: "d", problems: [], ...over };
}

test("derives status, editability and keys", () => {
  expect(guardrailStatus(item({}))).toBe("ok");
  expect(guardrailStatus(item({ enabled: false }))).toBe("disabled");
  expect(guardrailStatus(item({ shadowedBy: "project" }))).toBe("overridden by project");
  expect(guardrailStatus(item({ problems: ["bad"] }))).toBe("invalid");
  expect(isEditable(item({ origin: "project" }))).toBe(true);
  expect(isEditable(item({ origin: "pack:a/b@1" }))).toBe(false);
  expect(guardrailKey(item({}))).toBe("user|g");
});

test("filters by projected text", () => {
  const rows = [item({ id: "a" }), item({ id: "b", on: ["beforeStep"] })];
  expect(filterGuardrails(rows, "").length).toBe(2);
  expect(filterGuardrails(rows, "beforestep").map((r) => r.id)).toEqual(["b"]);
  expect(guardrailText(rows[0] ?? item({}))).toContain("scripts/g.py");
});
