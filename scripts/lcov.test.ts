import { describe, expect, it } from "bun:test";
import { percent, parseLcov, rateOf, sourcesByPackage } from "./lcov.js";

const text = [
  "TN:",
  "SF:packages/core/src/a.ts",
  "DA:1,3",
  "DA:2,0",
  "end_of_record",
  "SF:packages/core/src/a.test.ts",
  "DA:1,1",
  "end_of_record",
  "SF:packages/sdk/src/b.ts",
  "DA:5,1",
  "end_of_record",
].join("\n");

describe("lcov", () => {
  it("parses line hits per file", () => {
    const files = parseLcov(text);
    expect(files.map((f) => f.file)).toEqual(["packages/core/src/a.ts", "packages/core/src/a.test.ts", "packages/sdk/src/b.ts"]);
    expect(files[0]?.lines.get(2)).toBe(0);
  });

  it("rates source files per package and skips tests", () => {
    const grouped = sourcesByPackage(parseLcov(text));
    expect([...grouped.keys()]).toEqual(["core", "sdk"]);
    expect(rateOf(grouped.get("core") ?? [])).toEqual({ hit: 1, total: 2 });
    expect(percent({ hit: 1, total: 2 })).toBe(50);
    expect(percent({ hit: 0, total: 0 })).toBe(100);
  });
});

test("parseLcov merges repeated records of the same file by summing hits", () => {
  const files = parseLcov("SF:a.ts\nDA:1,0\nDA:2,1\nend_of_record\nSF:a.ts\nDA:1,2\nDA:3,0\nend_of_record\n");
  expect(files).toHaveLength(1);
  expect([...(files[0]?.lines ?? [])]).toEqual([
    [1, 2],
    [2, 1],
    [3, 0],
  ]);
});
