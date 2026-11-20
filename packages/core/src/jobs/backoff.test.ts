import { expect, test } from "bun:test";
import { jobBackoffMs } from "./backoff.js";

test("grows exponentially with jitter and caps", () => {
  expect(jobBackoffMs(1, () => 0.5)).toBe(1000);
  expect(jobBackoffMs(3, () => 0.5)).toBe(4000);
  expect(jobBackoffMs(9, () => 0.5)).toBe(32000);
  expect(jobBackoffMs(1, () => 0)).toBe(800);
  expect(jobBackoffMs(1, () => 1)).toBe(1200);
});
