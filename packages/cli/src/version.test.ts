import { readFileSync } from "node:fs";
import { describe, expect, it } from "bun:test";
import { cliVersion, parseVersion, versionSummary } from "./version.js";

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

  it("parseVersion returns the version field", () => {
    expect(parseVersion('{"version":"1.2.3"}')).toBe("1.2.3");
  });

  it("parseVersion throws when version is missing or not a string", () => {
    expect(() => parseVersion("{}")).toThrow("package.json has no version");
    expect(() => parseVersion('{"version":1}')).toThrow("package.json has no version");
  });
});
