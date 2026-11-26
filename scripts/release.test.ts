import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { FILES } from "./desktop-version.ts";
import { bumpFiles, isPrerelease, isVersion, packageFiles, runRelease, tagVersion, verifyProblems } from "./release.ts";

const PACKAGES = ["package.json", "packages/a/package.json", "tests/package.json"];

const tree = (version: string, lock = version): Record<string, string> => ({
  "package.json": `{\n  "name": "root",\n  "version": "${version}"\n}`,
  "packages/a/package.json": `{\n  "name": "a",\n  "version": "${version}"\n}`,
  "tests/package.json": `{\n  "name": "t",\n  "version": "${version}",\n  "dependencies": {"x": {"version": "9"}}\n}`,
  [FILES.package]: `{\n  "name": "@arise/desktop",\n  "version": "${version}"\n}`,
  [FILES.tauriConf]: `{\n  "version": "${version}"\n}`,
  [FILES.cargoToml]: `[package]\nname = "arise-desktop"\nversion = "${version}"\n`,
  [FILES.cargoLock]: `[[package]]\nname = "arise-desktop"\nversion = "${lock}"\n`,
});

const reader = (set: Record<string, string>) => (file: string) => set[file] ?? "";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("release versions", () => {
  it("parses release tags", () => {
    expect(tagVersion("v1.2.3")).toBe("1.2.3");
    expect(tagVersion("v1.0.0-rc.12")).toBe("1.0.0-rc.12");
  });

  it("rejects malformed tags", () => {
    for (const tag of ["1.2.3", "v1.2", "v1.2.3-beta.1", "v1.2.3-rc", "vv1.2.3", ""]) {
      expect(() => tagVersion(tag)).toThrow("must look like");
    }
  });

  it("recognises prereleases and versions", () => {
    expect(isPrerelease("1.0.0-rc.1")).toBe(true);
    expect(isPrerelease("1.0.0")).toBe(false);
    expect(isVersion("1.0.0-rc.1")).toBe(true);
    expect(isVersion("1.0")).toBe(false);
  });
});

describe("verify and bump", () => {
  it("accepts a tree in lockstep with the tag", () => {
    expect(verifyProblems("1.0.0", reader(tree("1.0.0")), PACKAGES)).toEqual([]);
  });

  it("reports every file that differs from the tag", () => {
    const problems = verifyProblems("1.0.1", reader(tree("1.0.0", "0.9.0")), PACKAGES);
    expect(problems).toContain("package.json: version 1.0.0 differs from 1.0.1");
    expect(problems).toContain("tests/package.json: version 1.0.0 differs from 1.0.1");
    expect(problems).toContain(`${FILES.cargoLock}: version 0.9.0 differs from 1.0.1`);
    expect(problems).toHaveLength(8);
  });

  it("reports a package without a version", () => {
    const set = { ...tree("1.0.0"), "packages/a/package.json": `{"name":"a"}` };
    expect(verifyProblems("1.0.0", reader(set), PACKAGES)).toEqual(["packages/a/package.json: version missing differs from 1.0.0"]);
  });

  it("bumps every package and the desktop files to a release candidate", () => {
    const set = tree("0.0.0");
    const updated = bumpFiles(reader(set), [...PACKAGES, FILES.package], "1.0.0-rc.1");
    const merged = { ...set, ...updated };
    expect(verifyProblems("1.0.0-rc.1", reader(merged), PACKAGES)).toEqual([]);
    expect(merged["tests/package.json"]).toContain('"x": {"version": "9"}');
  });

  it("rejects an invalid version without touching files", () => {
    expect(() => bumpFiles(reader(tree("0.0.0")), PACKAGES, "1.0")).toThrow("must look like");
  });
});

describe("package discovery", () => {
  it("lists the root, workspace and tests packages", () => {
    const root = mkdtempSync(join(tmpdir(), "arise-release-"));
    dirs.push(root);
    for (const dir of ["packages/b", "packages/a", "packages/no-manifest", "tests"]) mkdirSync(join(root, dir), { recursive: true });
    for (const file of ["package.json", "packages/a/package.json", "packages/b/package.json", "tests/package.json"]) {
      writeFileSync(join(root, file), "{}");
    }
    expect(packageFiles(root)).toEqual(["package.json", "packages/a/package.json", "packages/b/package.json", "tests/package.json"]);
  });
});

it("synchronizes the Bun workspace lockfile during a bump and keeps frozen installs valid", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-bump-"));
  dirs.push(root);
  const set = tree("0.0.0");
  set["package.json"] = '{"name":"root","version":"0.0.0","workspaces":["packages/*","tests"]}';
  set["tests/package.json"] = '{"name":"tests","version":"0.0.0"}';
  mkdirSync(join(root, "packages/a"), { recursive: true });
  mkdirSync(join(root, "packages/desktop/src-tauri"), { recursive: true });
  mkdirSync(join(root, "tests"), { recursive: true });
  for (const [file, text] of Object.entries(set)) writeFileSync(join(root, file), text);
  expect(runRelease(["bump", "1.0.0-rc.1"], root)).toEqual([]);
  expect(readFileSync(join(root, "bun.lock"), "utf8")).toContain('"version": "1.0.0-rc.1"');
  expect(Bun.spawnSync(["bun", "install", "--frozen-lockfile", "--ignore-scripts"], { cwd: root }).exitCode).toBe(0);
  expect(runRelease(["verify-tag", "v1.0.0-rc.1"], root)).toEqual([]);
  expect(() => runRelease(["unexpected", "1.0.0"], root)).toThrow("usage:");
});
