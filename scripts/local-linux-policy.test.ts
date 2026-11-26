import { expect, test } from "bun:test";
import { archivePaths, buildManifest, buildMode, completedManifest, nativeBuilder, requireClean } from "./local-linux-policy.ts";
import { containerSteps, requireBundles, validationSteps } from "./local-linux-container.ts";

test("only a native Linux x64 host and daemon can claim native validation", () => {
  expect(buildMode({ platform: "linux", arch: "x64", daemonArch: "x86_64" }, false)).toBe("native");
  expect(nativeBuilder({ platform: "linux", arch: "x64", daemonArch: "amd64" })).toBe(true);
  for (const host of [
    { platform: "darwin", arch: "arm64", daemonArch: "x86_64" },
    { platform: "darwin", arch: "x64", daemonArch: "x86_64" },
    { platform: "linux", arch: "arm64", daemonArch: "x86_64" },
    { platform: "linux", arch: "x64", daemonArch: "aarch64" },
  ]) {
    expect(() => buildMode(host, false)).toThrow("--emulated-build-only");
    expect(buildMode(host, true)).toBe("emulated-build-only");
  }
});

test("source policy excludes local configuration and environment files at every depth", () => {
  expect(archivePaths(["a.ts", ".env", ".env.example", "x/.env.local", ".arise/config.yaml", "x/.git/config", "README.md"])).toEqual([
    "a.ts",
    "README.md",
  ]);
  expect(() => requireClean(" M source.ts")).toThrow("uncommitted");
  expect(() => requireClean("A  source.ts")).toThrow("uncommitted");
  expect(() => requireClean("D  source.ts")).toThrow("uncommitted");
  expect(() => requireClean("")).not.toThrow();
});

test("manifest never grants release readiness or claims emulated smoke passed", () => {
  const emulated = buildManifest("emulated-build-only", "abc", true);
  expect(emulated.nativePerformance).toBe("NOT native performance validated");
  expect(emulated.daemonHealthAndExtractedSidecars).toBe("not-tested");
  expect(emulated.releaseReady).toBe(false);
  expect(emulated.publication).toBe("disabled");
  expect(emulated.binaryAndBundleSizes).toBe("passed-existing-limits");
  expect(buildManifest("native", "abc", true).nativePerformance).toBe("passed-existing-binary-smoke");
  expect(buildManifest("native", "abc").status).toBe("incomplete");
  const raw = JSON.stringify(emulated);
  expect(completedManifest(raw, "emulated-build-only", "abc")).toBe(raw);
  expect(() => completedManifest(JSON.stringify(buildManifest("native", "abc")), "native", "abc")).toThrow("completed");
  expect(() => completedManifest(raw, "native", "abc")).toThrow("completed");
  expect(() => completedManifest(raw, "emulated-build-only", "different")).toThrow("completed");
});

test("build recipe freezes dependencies, builds both CLI architectures and locks Tauri", () => {
  const steps = containerSteps("native");
  expect(steps[0]).toEqual(["bun", "install", "--frozen-lockfile"]);
  expect(steps[1]).toContain("--target=linux-arm64");
  expect(steps[1]).toContain("--target=linux-x64");
  expect(steps.at(-1)).toEqual([
    "bun",
    "run",
    "--filter",
    "@arise/desktop",
    "tauri",
    "build",
    "--target",
    "x86_64-unknown-linux-gnu",
    "--bundles",
    "appimage,deb",
    "--",
    "--locked",
  ]);
  expect(steps[2]).toEqual(["bun", "run", "binary:smoke", "--no-build", "--binary=dist/arise-linux-x64", "--idle=60"]);
  expect(containerSteps("emulated-build-only").flat()).not.toContain("binary:smoke");
});

test("Debian normalization precedes size, extraction and unchanged native sidecar smoke", () => {
  const bundles = { deb: "/output/test.deb", appimage: "/output/test.AppImage" };
  const steps = validationSteps("native", "1.0.0-rc.2", bundles);
  expect(steps[0]).toEqual(["bun", "scripts/debian-version.ts", "1.0.0-rc.2", bundles.deb]);
  expect(steps[1]).toEqual(["bun", "scripts/size-budget.ts", "150", bundles.deb, bundles.appimage]);
  expect(steps.filter((step) => step.includes("binary:smoke"))).toHaveLength(2);
  expect(steps.flat().some((arg) => arg.startsWith("--startup-ms"))).toBe(false);
  expect(validationSteps("emulated-build-only", "1.0.0-rc.2", bundles).flat()).not.toContain("binary:smoke");
  expect(requireBundles([bundles.deb, bundles.appimage])).toEqual(bundles);
  expect(() => requireBundles([bundles.deb])).toThrow("exactly one");
  expect(() => requireBundles([bundles.deb, bundles.deb, bundles.appimage])).toThrow("exactly one");
});
