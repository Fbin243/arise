import { expect, test } from "bun:test";
import { BUILTIN_TARGETS, SCRIPT_KINDS, SCRIPT_OUTCOMES_V2, SCRIPT_PROTOCOL, SCRIPT_PROTOCOLS } from "./script.js";

test("exposes the script protocol version, kinds and built-in delivery targets", () => {
  expect(SCRIPT_PROTOCOL).toBe(1);
  expect(SCRIPT_KINDS).toEqual(["step", "cron", "webhook", "notify", "watch", "guardrail", "route"]);
  expect(BUILTIN_TARGETS).toContain("local");
});

test("exposes protocol 2 constants without changing the default protocol", () => {
  expect(SCRIPT_PROTOCOL).toBe(1);
  expect(SCRIPT_PROTOCOLS).toEqual([1, 2]);
  expect(SCRIPT_OUTCOMES_V2).toEqual(["success", "fail", "revise", "wait", "retry", "halt"]);
});
