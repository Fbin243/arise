import { describe, expect, it } from "bun:test";
import { FILES, readVersions, setVersion, versionProblems } from "./desktop-version.ts";

const files = (version: string, lock = version): Record<string, string> => ({
  [FILES.root]: `{"name":"arise-monorepo","version":"${version}"}`,
  [FILES.package]: `{\n  "name": "@arise/desktop",\n  "version": "${version}"\n}`,
  [FILES.tauriConf]: `{\n  "productName": "Arise",\n  "version": "${version}"\n}`,
  [FILES.cargoToml]: `[package]\nname = "arise-desktop"\nversion = "${version}"\nedition = "2021"\n\n[dependencies]\nurl = { version = "2" }\n`,
  [FILES.cargoLock]: `[[package]]\nname = "other"\nversion = "9.9.9"\n\n[[package]]\nname = "arise-desktop"\nversion = "${lock}"\n`,
});

const read = (set: Record<string, string>) => (file: string) => set[file] ?? "";

describe("desktop version lockstep", () => {
  it("reads the version of every file", () => {
    expect(readVersions(read(files("1.2.3")))).toEqual({
      root: "1.2.3",
      package: "1.2.3",
      tauriConf: "1.2.3",
      cargoToml: "1.2.3",
      cargoLock: "1.2.3",
    });
  });

  it("accepts matching versions", () => {
    expect(versionProblems(readVersions(read(files("1.2.3"))))).toEqual([]);
  });

  it("reports a lockfile that lags behind", () => {
    const problems = versionProblems(readVersions(read(files("1.2.3", "1.2.2"))));
    expect(problems).toEqual([`${FILES.cargoLock}: version 1.2.2 differs from 1.2.3`]);
  });

  it("compares against an explicit expected version", () => {
    const problems = versionProblems(readVersions(read(files("1.2.3"))), "2.0.0");
    expect(problems).toHaveLength(5);
    expect(problems[0]).toBe("package.json: version 1.2.3 differs from 2.0.0");
  });

  it("reports files without a version", () => {
    const set = { ...files("1.0.0"), [FILES.cargoLock]: "" };
    expect(versionProblems(readVersions(read(set)))).toEqual([`${FILES.cargoLock}: version not found`]);
  });

  it("sets every desktop file to the new version", () => {
    const updated = setVersion(files("0.0.0"), "0.1.0");
    const merged = { ...files("0.0.0"), ...updated };
    expect(readVersions(read(merged))).toEqual({
      root: "0.0.0",
      package: "0.1.0",
      tauriConf: "0.1.0",
      cargoToml: "0.1.0",
      cargoLock: "0.1.0",
    });
    expect(merged[FILES.cargoLock]).toContain('name = "other"\nversion = "9.9.9"');
    expect(merged[FILES.cargoToml]).toContain('url = { version = "2" }');
  });
});
