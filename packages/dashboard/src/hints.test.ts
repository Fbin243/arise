import { describe, expect, test } from "bun:test";
import { hintLabels, matchHints } from "./hints";

describe("hintLabels", () => {
  test("uses single letters while they suffice", () => {
    expect(hintLabels(2, "ab")).toEqual(["a", "b"]);
    expect(hintLabels(3, "ab")).toEqual(["aa", "ab", "ba"]);
  });
  test("labels are unique and prefix-free", () => {
    const labels = hintLabels(100);
    expect(new Set(labels).size).toBe(100);
    expect(labels.every((a) => labels.every((b) => a === b || !b.startsWith(a)))).toBe(true);
  });
  test("empty for no targets", () => {
    expect(hintLabels(0)).toEqual([]);
  });
});

describe("matchHints", () => {
  test("filters by typed prefix", () => {
    expect(matchHints(["aa", "ab", "ba"], "a")).toEqual([0, 1]);
    expect(matchHints(["aa", "ab", "ba"], "ba")).toEqual([2]);
    expect(matchHints(["aa"], "z")).toEqual([]);
  });
});
