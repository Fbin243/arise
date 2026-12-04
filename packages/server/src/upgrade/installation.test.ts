import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INSTALL_MARKER, type InstallProbe, detectInstallation } from "./installation.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true, force: true });
  }
});

function fixture(marker = true): { home: string; exec: string; probe: InstallProbe } {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "arise-install-kind-")));
  dirs.push(home);
  const bin = join(home, "bin");
  mkdirSync(bin);
  const exec = join(bin, "arise");
  writeFileSync(exec, "x");
  if (marker) writeFileSync(join(bin, INSTALL_MARKER), JSON.stringify({ schema: 1, source: "install.sh", version: "1.0.0" }));
  return {
    home,
    exec,
    probe: {
      runtime: "compiled",
      execPath: exec,
      parentPid: undefined,
      homeDir: home,
      platform: "darwin",
      arch: "arm64",
      uid: process.getuid?.(),
    },
  };
}

describe("detectInstallation", () => {
  test("accepts a marked user-owned binary", () => {
    const f = fixture();
    expect(detectInstallation(f.probe)).toMatchObject({
      kind: "standalone-binary",
      applyMechanism: "daemon",
      canApply: true,
      reason: "ok",
      destination: f.exec,
      manual: null,
    });
  });

  test("source checkouts get manual steps", () => {
    const f = fixture();
    const result = detectInstallation({ ...f.probe, runtime: "source" });
    expect(result).toMatchObject({ kind: "source", canApply: false, reason: "source-checkout" });
    expect(result.manual?.steps.join(" ")).toContain("git pull");
  });

  test("desktop ownership selects the shell path without claiming updater support from a parent PID", () => {
    const f = fixture();
    expect(detectInstallation({ ...f.probe, parentPid: 4242 })).toMatchObject({
      kind: "desktop-sidecar",
      applyMechanism: "desktop",
      canApply: false,
      reason: "desktop-updater-unavailable",
    });
  });

  test("manual installations never advertise the daemon apply mechanism", () => {
    const f = fixture(false);
    expect(detectInstallation(f.probe)).toMatchObject({ applyMechanism: "manual", canApply: false });
    expect(detectInstallation({ ...f.probe, runtime: "source" })).toMatchObject({ applyMechanism: "manual", canApply: false });
  });

  test("package-managed locations are externally managed", () => {
    const f = fixture();
    expect(detectInstallation({ ...f.probe, execPath: "/usr/bin/arise" })).toMatchObject({ kind: "unknown", reason: "executable-missing" });
    expect(detectInstallation({ ...f.probe, execPath: "/usr/bin/env" })).toMatchObject({
      kind: "externally-managed",
      reason: "package-manager",
    });
  });

  test("symlinked executables are not guessed", () => {
    const f = fixture();
    const link = join(f.home, "bin", "arise-link");
    symlinkSync(f.exec, link);
    expect(detectInstallation({ ...f.probe, execPath: link })).toMatchObject({ kind: "unknown", reason: "symlinked-executable" });
  });

  test("binaries outside the user home are rejected", () => {
    const f = fixture();
    expect(detectInstallation({ ...f.probe, homeDir: join(f.home, "elsewhere") })).toMatchObject({
      reason: "outside-user-home",
      canApply: false,
    });
  });

  test("root or foreign owners are rejected", () => {
    const f = fixture();
    expect(detectInstallation({ ...f.probe, uid: 0 })).toMatchObject({ reason: "not-user-owned" });
    expect(detectInstallation({ ...f.probe, uid: undefined })).toMatchObject({ reason: "not-user-owned" });
  });

  test("read-only destinations are rejected", () => {
    const f = fixture();
    chmodSync(join(f.home, "bin"), 0o500);
    const result = detectInstallation(f.probe);
    chmodSync(join(f.home, "bin"), 0o700);
    expect(result).toMatchObject({ canApply: false });
  });

  test("binaries without an installer marker are not guessed", () => {
    const f = fixture(false);
    expect(detectInstallation(f.probe)).toMatchObject({ kind: "unknown", reason: "no-install-marker", canApply: false });
    writeFileSync(join(f.home, "bin", INSTALL_MARKER), "{broken");
    expect(detectInstallation(f.probe)).toMatchObject({ reason: "no-install-marker" });
  });

  test("unsupported platforms are rejected", () => {
    const f = fixture();
    expect(detectInstallation({ ...f.probe, platform: "win32" })).toMatchObject({ reason: "unsupported-platform" });
    expect(detectInstallation({ ...f.probe, arch: "ia32" })).toMatchObject({ reason: "unsupported-platform" });
  });
});
