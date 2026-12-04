import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import { tagVersion } from "./release.ts";

export function macRunner(value: string | undefined): string[] {
  const labels: unknown = JSON.parse(value || '["self-hosted","macOS","ARM64","arise"]');
  if (
    !Array.isArray(labels) ||
    labels.length === 0 ||
    !labels.every((label: unknown) => typeof label === "string" && /^[\w.-]+$/.test(label))
  ) {
    throw new Error("ARISE_MAC_RUNNER must be a nonempty JSON array of runner labels");
  }
  return labels;
}

export function ciConfig(env: Record<string, string | undefined>): Record<string, string> {
  const include = [{ os: macRunner(env["ARISE_MAC_RUNNER"]) }];
  if (env["LINUX_CI"] === "true") include.push({ os: ["ubuntu-22.04"] });
  return { mac_runner: JSON.stringify(macRunner(env["ARISE_MAC_RUNNER"])), ci_matrix: JSON.stringify({ include }) };
}

export function expectedAssets(version: string, targets: readonly string[], desktops: readonly string[]): string[] {
  return [
    ...targets.map((target) => `arise-${version}-${target}.tar.gz`),
    ...desktops.flatMap((target) => {
      const build = `${target}-desktop-build.json`;
      if (target === "darwin-arm64")
        return [`${target}-Arise_${version}_aarch64.dmg`, `${target}-Arise_${version}_aarch64.app.tar.gz`, build];
      const arch = target === "linux-x64" ? "amd64" : "aarch64";
      const debArch = target === "linux-x64" ? "amd64" : "arm64";
      return [`${target}-Arise_${version}_${arch}.AppImage`, `${target}-Arise_${version}_${debArch}.deb`, build];
    }),
  ].sort();
}

export function validateAssets(expected: readonly string[], actual: readonly string[]): void {
  if (JSON.stringify([...expected].sort()) !== JSON.stringify([...actual].sort()))
    throw new Error("Release asset inventory does not match enabled rows");
}

export function releaseConfig(env: Record<string, string | undefined>, version: string): Record<string, string> {
  const tag = env["INPUT_TAG"] || (env["GITHUB_REF_TYPE"] === "tag" ? env["GITHUB_REF_NAME"] : undefined) || `v${version}`;
  const parsed = tagVersion(tag);
  const os = macRunner(env["ARISE_MAC_RUNNER"]);
  const include = [{ os, triple: "aarch64-apple-darwin", target: "darwin-arm64", bundles: "app" }];
  const cli = [{ os, name: "macos", targets: "darwin-arm64 darwin-x64", native: "darwin-arm64" }];
  if (env["LINUX_RELEASE"] === "true") {
    include.push({ os: ["ubuntu-22.04"], triple: "x86_64-unknown-linux-gnu", target: "linux-x64", bundles: "appimage,deb" });
    cli.push({ os: ["ubuntu-latest"], name: "linux-x64", targets: "linux-x64", native: "linux-x64" });
    cli.push({ os: ["ubuntu-24.04-arm"], name: "linux-arm64", targets: "linux-arm64", native: "linux-arm64" });
    if (env["ARM_RUNNERS"] === "true") {
      include.push({ os: ["ubuntu-22.04-arm"], triple: "aarch64-unknown-linux-gnu", target: "linux-arm64", bundles: "appimage,deb" });
    }
  }
  const assets = expectedAssets(
    parsed,
    cli.flatMap((row) => row.targets.split(" ")),
    include.map((row) => row.target),
  );
  return {
    tag,
    version: parsed,
    mac_runner: JSON.stringify(os),
    cli_matrix: JSON.stringify({ include: cli }),
    desktop_matrix: JSON.stringify({ include }),
    expected_assets: JSON.stringify(assets),
  };
}

if (import.meta.main && process.argv[2] === "validate-assets") {
  const expected: unknown = JSON.parse(Bun.env["EXPECTED_ASSETS"] ?? "null");
  if (!Array.isArray(expected) || !expected.every((name: unknown) => typeof name === "string"))
    throw new Error("EXPECTED_ASSETS must be a string array");
  validateAssets(expected, readdirSync("release"));
} else if (import.meta.main && process.argv[2] === "ci") {
  const output = Bun.env["GITHUB_OUTPUT"];
  if (output === undefined) throw new Error("GITHUB_OUTPUT is required");
  appendFileSync(
    output,
    Object.entries(ciConfig(Bun.env))
      .map(([key, value]) => `${key}=${value}\n`)
      .join(""),
  );
} else if (import.meta.main) {
  if (process.argv.length > 2) throw new Error("usage: bun scripts/release-config.ts [ci|validate-assets]");
  const pkg: unknown = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  if (typeof pkg !== "object" || pkg === null || !("version" in pkg) || typeof pkg.version !== "string") {
    throw new Error("root package version is missing");
  }
  const output = Bun.env["GITHUB_OUTPUT"];
  if (output === undefined) throw new Error("GITHUB_OUTPUT is required");
  appendFileSync(
    output,
    Object.entries(releaseConfig(Bun.env, pkg.version))
      .map(([key, value]) => `${key}=${value}\n`)
      .join(""),
  );
}
