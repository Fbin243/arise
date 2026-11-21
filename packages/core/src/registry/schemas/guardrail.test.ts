import { expect, test } from "bun:test";
import { GuardrailSchema, lowerGuardrail } from "./guardrail.js";

test("guardrails require on and a script path", () => {
  const doc = GuardrailSchema.parse({ on: ["beforeAgent"], run: "scripts/redact.py" });
  expect(lowerGuardrail(doc).points).toEqual(["beforeAgent"]);
  expect(GuardrailSchema.safeParse({ on: ["beforeAgent"], run: "r.py", extra: 1 }).success).toBe(false);
});
