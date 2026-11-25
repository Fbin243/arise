import { readFileSync } from "node:fs";
import { describe, expect, it } from "bun:test";
import { cliVersion, versionSummary } from "./version.js";

function readPackageVersion(): string {
  const data: unknown = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  if (typeof data === "object" && data !== null && "version" in data && typeof data.version === "string") {
    return data.version;
  }
  throw new Error("package.json has no version");
}

describe("version", () => {
  it("cliVersion matches package.json", () => {
    expect(cliVersion()).toBe(readPackageVersion());
    expect(cliVersion()).toMatch(/^\d+\.\d+\.\d+/);
    expect(versionSummary()).toBe(`arise ${readPackageVersion()} (api 1, config 1)`);
  });
});
