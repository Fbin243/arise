import { appendFileSync, readFileSync } from "node:fs";
import { tagVersion } from "./release.ts";
import { loadPatterns } from "./denylist-scan.ts";

export function denylistPolicy(visibility: string | undefined, patterns: readonly string[]): string | undefined {
  if (patterns.length > 0) return undefined;
  if (visibility !== "true") throw new Error("Public release requires real denylist patterns; content scan was not performed");
  return "WARNING: Content denylist scan was not performed because patterns are unavailable. Forbidden-path checks ran. Private RC publication may proceed with this limitation disclosed; real-pattern content and history scans are mandatory before making the repository public.";
}

function reportDenylistPolicy(): void {
  const { patterns } = loadPatterns(Bun.env);
  const warning = denylistPolicy(Bun.env["ARISE_PRIVATE_REPOSITORY"], patterns);
  if (warning !== undefined) console.warn(`::warning::${warning}`);
  const summary = Bun.env["GITHUB_STEP_SUMMARY"];
  if (summary !== undefined) appendFileSync(summary, `${warning ?? "Content denylist scan enforced with configured patterns."}\n`);
  const output = Bun.env["GITHUB_OUTPUT"];
  if (output !== undefined) appendFileSync(output, `content_scan=${String(warning === undefined)}\n`);
}

export function releaseConfig(env: Record<string, string | undefined>, version: string): Record<string, string> {
  const tag = env["INPUT_TAG"] || (env["GITHUB_REF_TYPE"] === "tag" ? env["GITHUB_REF_NAME"] : undefined) || `v${version}`;
  const parsed = tagVersion(tag);
  const include = [
    { os: "macos-15", triple: "aarch64-apple-darwin", target: "darwin-arm64", bundles: "dmg" },
    { os: "macos-15-intel", triple: "x86_64-apple-darwin", target: "darwin-x64", bundles: "dmg" },
    { os: "ubuntu-22.04", triple: "x86_64-unknown-linux-gnu", target: "linux-x64", bundles: "appimage,deb" },
  ];
  if (env["ARM_RUNNERS"] === "true") {
    include.push({ os: "ubuntu-22.04-arm", triple: "aarch64-unknown-linux-gnu", target: "linux-arm64", bundles: "appimage,deb" });
  }
  return { tag, version: parsed, desktop_matrix: JSON.stringify({ include }) };
}

if (import.meta.main && process.argv[2] === "denylist-policy") reportDenylistPolicy();
else if (import.meta.main) {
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
