import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import adapters from "../packages/adapters/package.json";
import { runtimeFixture } from "./runtime-fixture";
import { packageRuntime, requireRuntime, runtimeVersion } from "./runtime-release";

test("runtime preflight refuses absent, mismatched, malformed and failing executables", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-runtime-preflight-"));
  const binary = join(root, "opencode");
  try {
    expect(() => requireRuntime(binary)).toThrow();
    for (const [output, exit] of [
      ["2.3.1", 0],
      [`opencode v${runtimeVersion()}-rc.1`, 0],
      [`other v${runtimeVersion()}`, 0],
      [`${runtimeVersion()}\nextra`, 0],
      [runtimeVersion(), 1],
    ] as const) {
      writeFileSync(binary, `#!/bin/sh\nprintf '%s\\n' '${output}'\nexit ${exit}\n`, { mode: 0o700 });
      expect(() => requireRuntime(binary)).toThrow("runtime acceptance cannot be skipped");
    }
    for (const output of [runtimeVersion(), `opencode v${runtimeVersion()}`]) {
      writeFileSync(binary, `#!/bin/sh\nprintf '%s\\n' '${output}'\n`, { mode: 0o700 });
      expect(() => requireRuntime(binary)).not.toThrow();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("runtime preflight CLI reads only the selected home's managed path without installation", () => {
  const home = mkdtempSync(join(tmpdir(), "arise-runtime-check-home-"));
  const script = join(import.meta.dir, "runtime-release.ts");
  const env = { HOME: home, PATH: "/usr/bin:/bin" };
  try {
    expect(Bun.spawnSync([process.execPath, script, "--check"], { env }).exitCode).not.toBe(0);
    const directory = join(home, ".local/share/arise/runtime");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "opencode"), `#!/bin/sh\nprintf '%s\\n' 'opencode v${runtimeVersion()}'\n`, { mode: 0o700 });
    expect(Bun.spawnSync([process.execPath, script, "--check"], { env }).exitCode).toBe(0);
    expect(readFileSync(join(directory, "opencode"), "utf8")).toContain(`opencode v${runtimeVersion()}`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("release metadata pins the runtime to the exact SDK dependency and bundles its installer", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-runtime-package-"));
  try {
    expect(runtimeVersion()).toBe(adapters.dependencies["@opencode/client"]);
    packageRuntime(join(dir, "release"));
    expect(readFileSync(join(dir, "release/opencode-version"), "utf8")).toBe(`${runtimeVersion()}\n`);
    expect(readFileSync(join(dir, "release/install-runtime.sh"), "utf8")).toBe(
      readFileSync(join(import.meta.dir, "install-runtime.sh"), "utf8"),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("source onboarding installs the same pinned runtime into an isolated user home", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-runtime-source-"));
  try {
    runtimeFixture(dir);
    const home = join(dir, "home");
    const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "runtime-release.ts"), "--install"], {
      env: {
        HOME: home,
        PATH: process.env["PATH"] ?? "/usr/bin:/bin",
        ARISE_OPENCODE_RELEASE_BASE: `file://${dir}`,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).toBe(0);
    expect(
      Bun.spawnSync([join(home, ".local/share/arise/runtime/opencode"), "--version"])
        .stdout.toString()
        .trim(),
    ).toBe(adapters.dependencies["@opencode/client"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
