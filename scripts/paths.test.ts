import { describe, expect, it } from "bun:test";
import { isPackageSource, pkgOf } from "./paths.js";

describe("paths", () => {
  it("derives the package of a file", () => {
    expect(pkgOf("packages/sdk/src/a.ts")).toBe("sdk");
    expect(pkgOf("tests/harness.ts")).toBe("tests");
  });

  it("treats tests and test support as non-source", () => {
    expect(isPackageSource("packages/core/src/a.ts")).toBe(true);
    expect(isPackageSource("packages/core/src/a.test.ts")).toBe(false);
    expect(isPackageSource("packages/core/src/test-support.ts")).toBe(false);
    expect(isPackageSource("packages/core/src/__tests__/fakes.ts")).toBe(false);
    expect(isPackageSource("scripts/rules.ts")).toBe(false);
  });
});
