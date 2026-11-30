import { expect, test } from "bun:test";
import { BUILTIN_TARGETS, SCRIPT_KINDS, SCRIPT_OUTCOMES, SCRIPT_PROTOCOL } from "./script.js";

test("exposes the script protocol version, kinds and built-in delivery targets", () => {
  expect(SCRIPT_PROTOCOL).toBe(2);
  expect(SCRIPT_KINDS).toEqual(["step", "cron", "webhook", "notify", "watch", "guardrail", "route"]);
  expect(BUILTIN_TARGETS).toContain("local");
});

test("exposes the unified outcomes", () => {
  expect(SCRIPT_OUTCOMES).toEqual(["success", "fail", "revise", "wait", "retry", "halt"]);
});
