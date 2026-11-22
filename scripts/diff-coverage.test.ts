import { describe, expect, it } from "bun:test";
import { addedLines, isMeasured, measureDiff } from "./diff-coverage.js";
import { parseLcov } from "./lcov.js";

const diff = [
  "+++ b/packages/core/src/a.ts",
  "@@ -1,2 +1,3 @@",
  "@@ -9 +10 @@",
  "@@ -20,2 +30,0 @@",
  "+++ b/packages/server/src/s.ts",
  "@@ -0,0 +1,2 @@",
  "+++ /dev/null",
].join("\n");

describe("addedLines", () => {
  it("expands hunks of the new file", () => {
    const added = addedLines(diff);
    expect(added.get("packages/core/src/a.ts")).toEqual([1, 2, 3, 10]);
    expect(added.get("packages/server/src/s.ts")).toEqual([1, 2]);
  });
});

describe("measureDiff", () => {
  const coverage = parseLcov(
    [
      "SF:packages/core/src/a.ts",
      "DA:1,1",
      "DA:2,0",
      "DA:10,4",
      "end_of_record",
      "SF:packages/server/src/s.ts",
      "DA:1,1",
      "end_of_record",
    ].join("\n"),
  );

  it("splits strict and loose buckets and ignores non executable lines", () => {
    const result = measureDiff(addedLines(diff), coverage, () => false);
    expect(result.strict).toEqual({ hit: 2, total: 3 });
    expect(result.loose).toEqual({ hit: 1, total: 1 });
    expect(result.uncovered).toEqual([{ file: "packages/core/src/a.ts", line: 2 }]);
  });

  it("measures only typescript package sources", () => {
    expect(isMeasured("packages/core/src/a.ts")).toBe(true);
    expect(isMeasured("packages/core/src/a.test.ts")).toBe(false);
    expect(isMeasured("packages/dashboard/src/a.ts")).toBe(false);
    expect(isMeasured("packages/server/src/a.tsx")).toBe(false);
    expect(isMeasured("scripts/a.ts")).toBe(false);
  });
});
