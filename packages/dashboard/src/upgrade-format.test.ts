import { expect, test } from "bun:test";
import { upgradeBytes } from "./upgrade-format";

test.each([
  [null, "Unknown"], [0, "0 bytes"], [100, "100 bytes"], [1_000, "1 KB"],
  [65_285_786, "65.3 MB"], [3_130_176_586, "3.1 GB"], [1_000_000_000_000, "1 TB"],
] as const)("formats upgrade size %s as %s", (bytes, expected) => {
  expect(upgradeBytes(bytes)).toBe(expected);
});
