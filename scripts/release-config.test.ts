import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { denylistPolicy, releaseConfig } from "./release-config.ts";

test("dry runs default to Apple silicon and Linux desktop runners without an Intel job", () => {
  const config = releaseConfig({}, "0.0.0");
  expect(config["tag"]).toBe("v0.0.0");
  expect(JSON.parse(config["desktop_matrix"] ?? "").include).toEqual([
    { os: "macos-15", triple: "aarch64-apple-darwin", target: "darwin-arm64", bundles: "dmg" },
    { os: "ubuntu-22.04", triple: "x86_64-unknown-linux-gnu", target: "linux-x64", bundles: "appimage,deb" },
  ]);
  expect(config["desktop_matrix"]).not.toContain("darwin-x64");
  expect(config["desktop_matrix"]).not.toContain("macos-15-intel");
});

test("dispatch tag wins over the ref and optional arm runners require opt-in", () => {
  const config = releaseConfig(
    { INPUT_TAG: "v1.0.0-rc.1", GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "v0.0.0", ARM_RUNNERS: "true" },
    "0.0.0",
  );
  expect(config["version"]).toBe("1.0.0-rc.1");
  expect(JSON.parse(config["desktop_matrix"] ?? "").include).toHaveLength(3);
  expect(config["desktop_matrix"]).not.toContain("macos-15-intel");
  expect(releaseConfig({ GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "v2.0.0" }, "0.0.0")["tag"]).toBe("v2.0.0");
});

test("CLI cross-compilation retains the Intel archive without an Intel runner", async () => {
  const workflow = await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text();
  expect(workflow).toContain("targets: darwin-arm64 darwin-x64");
  expect(workflow).toContain("native: darwin-arm64");
  expect(workflow).not.toContain("macos-15-intel");
});

test("rejects shell and output-file injection before writing outputs", () => {
  for (const tag of ["v1.0.0\nbad=value", "v1.0.0\n", "$(touch bad)", "v1.0.0;exit", "v1.0.0-beta.1"]) {
    expect(() => releaseConfig({ INPUT_TAG: tag }, "0.0.0")).toThrow("must look like");
  }
});

test("missing content patterns warn for private RCs but cannot pass a public release", () => {
  expect(denylistPolicy("true", [])).toContain("Content denylist scan was not performed");
  expect(denylistPolicy("true", [])).toContain("history scans are mandatory");
  expect(() => denylistPolicy("false", [])).toThrow("Public release requires real denylist patterns");
  expect(() => denylistPolicy(undefined, [])).toThrow("Public release requires real denylist patterns");
  expect(denylistPolicy("true", ["test-only"])).toBeUndefined();
  expect(denylistPolicy("false", ["test-only"])).toBeUndefined();
});

test("workflow always runs the scan before the visibility policy and carries its status to notes", async () => {
  const workflow = await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text();
  expect(workflow).toContain("bun run denylist\n          bun scripts/release-config.ts denylist-policy");
  expect(workflow).toMatch(/ARISE_PRIVATE_REPOSITORY: \$\{\{ github\.event\.repository\.private \}\}/);
  expect(workflow).toMatch(/content_scan: \$\{\{ steps\.denylist\.outputs\.content_scan \}\}/);
  expect(workflow).toMatch(/ARISE_CONTENT_SCAN: \$\{\{ needs\.verify\.outputs\.content_scan \}\}/);
});

test("policy command rejects public blank or comment-only configuration and discloses private missing scan", () => {
  const home = mkdtempSync(join(tmpdir(), "arise-release-policy-"));
  try {
    const output = join(home, "output");
    const summary = join(home, "summary");
    const command = ["bun", join(import.meta.dir, "release-config.ts"), "denylist-policy"];
    const env = { ...Bun.env, ARISE_HOME: home, ARISE_DENYLIST: "", GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary };
    const publicMissing = Bun.spawnSync(command, { env: { ...env, ARISE_PRIVATE_REPOSITORY: "false" } });
    expect(publicMissing.exitCode).toBe(1);
    const publicEmpty = Bun.spawnSync(command, {
      env: { ...env, ARISE_PRIVATE_REPOSITORY: "false", ARISE_DENYLIST: "  \n# no configured patterns" },
    });
    expect(publicEmpty.exitCode).toBe(1);
    const privateMissing = Bun.spawnSync(command, { env: { ...env, ARISE_PRIVATE_REPOSITORY: "true" } });
    expect(privateMissing.exitCode).toBe(0);
    expect(privateMissing.stderr.toString()).toContain("::warning::");
    expect(readFileSync(output, "utf8")).toBe("content_scan=false\n");
    expect(readFileSync(summary, "utf8")).toContain("Content denylist scan was not performed");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
