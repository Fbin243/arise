import { expect, test } from "bun:test";
import { shortTitle } from "./title";

test("keeps short titles", () => {
  expect(shortTitle("  Fix   login ")).toBe("Fix login");
});

test("shortens long titles at a word", () => {
  const out = shortTitle(`${"word ".repeat(30)}end`);
  expect(out.length).toBeLessThanOrEqual(72);
  expect(out.endsWith("…")).toBe(true);
});
