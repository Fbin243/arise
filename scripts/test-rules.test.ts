import { describe, expect, it } from "bun:test";
import { isChecked, missingTests, testsWithoutAssertion } from "./test-rules.js";

const exempt = { basenames: ["index.ts"], files: ["packages/core/src/types.ts"] };

describe("testsWithoutAssertion", () => {
  it("reports blocks that never assert", () => {
    const src = ['it("a", () => {', "  run();", "});", 'test("b", async () => {', "  expect(1).toBe(1);", "});"].join("\n");
    expect(testsWithoutAssertion(src)).toEqual([1]);
  });

  it("looks inside each tables and skipIf wrappers", () => {
    const src = [
      'test.each([[1], [2]])("a %s", (n) => { run(n); });',
      'test.each([[1]])("b", (n) => { expect(n).toBe(1); });',
      'it.skipIf(true)("c", () => { run(); });',
    ].join("\n");
    expect(testsWithoutAssertion(src)).toEqual([1, 3]);
  });

  it("ignores todo tests, strings and nested parentheses", () => {
    const src = ['it.todo("later");', 'it("p", () => { const s = ")"; expect(s).toBe(")"); });', 'const item = "it(x)";'].join("\n");
    expect(testsWithoutAssertion(src)).toEqual([]);
  });

  it("accepts assertion helpers", () => {
    expect(testsWithoutAssertion('it("h", () => { expectOk(run()); assertState(1); });')).toEqual([]);
  });
});

describe("missingTests", () => {
  const files = [
    "packages/core/src/a.ts",
    "packages/core/src/a.test.ts",
    "packages/core/src/b.ts",
    "packages/core/src/sub/c.ts",
    "packages/core/src/sub/__tests__/c.test.ts",
    "packages/core/src/index.ts",
    "packages/core/src/types.ts",
    "packages/core/src/test-support.ts",
    "packages/sdk/src/d.ts",
    "packages/server/src/e.ts",
  ];

  it("lists checked sources without a sibling or __tests__ test", () => {
    expect(missingTests(files, exempt)).toEqual(["packages/core/src/b.ts", "packages/sdk/src/d.ts"]);
  });

  it("only checks core and sdk typescript sources", () => {
    expect(isChecked("packages/server/src/e.ts", exempt)).toBe(false);
    expect(isChecked("packages/core/src/a.test.ts", exempt)).toBe(false);
    expect(isChecked("packages/core/src/index.ts", exempt)).toBe(false);
    expect(isChecked("packages/core/src/b.ts", exempt)).toBe(true);
  });
});
