import { expect, test } from "bun:test";
import { WATCH_ORIGINS, backgroundKey, stableParams } from "./records.js";

test("orders params stably so equal watches share a key", () => {
  expect(stableParams({ b: "2", a: "1" })).toBe(stableParams({ a: "1", b: "2" }));
  expect(stableParams({ a: "1" })).not.toBe(stableParams({ a: "2" }));
  expect(WATCH_ORIGINS).toContain("background");
  expect(backgroundKey("w", { a: "1" })).toContain("w");
});
