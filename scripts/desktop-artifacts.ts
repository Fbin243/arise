import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { computeBuildId } from "../packages/server/src/upgrade/build-id.ts";
import { ManifestSchema } from "../packages/server/src/upgrade/metadata.ts";
import { signManifest } from "../packages/server/src/upgrade/signing.ts";
import { expectedAssets, validateAssets } from "./release-config.ts";
import { tagVersion } from "./release.ts";
import type { ReleasePublication } from "./release-publication.ts";
import { desktopUpdaterFiles, writeDesktopUpdater } from "./desktop-updater.ts";

const TARGETS = ["darwin-arm64", "linux-x64", "linux-arm64"] as const;
type Target = (typeof TARGETS)[number];

interface DesktopBuild {
  target: Target;
  version: string;
  assetsHash: string;
  buildId: string;
}

function targetOf(value: string): Target {
  const target = TARGETS.find((candidate) => candidate === value);
  if (target === undefined) throw new Error("unsupported desktop release target");
  return target;
}

function stringField(value: unknown, name: string): string {
  if (typeof value !== "object" || value === null) throw new Error("desktop build metadata must be an object");
  const field = Object.entries(value).find(([key]) => key === name)?.[1];
  if (typeof field !== "string" || field === "") throw new Error(`desktop build metadata requires ${name}`);
  return field;
}

function buildInfo(raw: unknown, target: Target): DesktopBuild {
  const version = stringField(raw, "version");
  const assetsHash = stringField(raw, "assetsHash");
  const buildId = stringField(raw, "buildId");
  if (computeBuildId(version, assetsHash) !== buildId) throw new Error("desktop build identity does not match its assets");
  return { target, version, assetsHash, buildId };
}

export function writeDesktopBuild(dir: string, target: string, infoFile: string): void {
  const selected = targetOf(target);
  const raw: unknown = JSON.parse(readFileSync(infoFile, "utf8"));
  const info = buildInfo(raw, selected);
  writeFileSync(join(dir, `${selected}-desktop-build.json`), `${JSON.stringify(info, null, 2)}\n`, { flag: "wx" });
}

function readBuild(dir: string, name: string, version: string): DesktopBuild {
  const raw: unknown = JSON.parse(readFileSync(join(dir, name), "utf8"));
  const target = targetOf(stringField(raw, "target"));
  const info = buildInfo(raw, target);
  if (name !== `${target}-desktop-build.json` || info.version !== version) throw new Error("desktop build target or version mismatch");
  return info;
}

function signedFile(dir: string, name: string, bytes: Uint8Array, signer: { privateKey: string; keyId: string }): void {
  writeFileSync(join(dir, name), signManifest(bytes, signer.privateKey, signer.keyId), { flag: "wx" });
}

export function signDesktopArtifacts(
  dir: string,
  tag: string,
  signer: { privateKey: string; keyId: string; repository?: string; publication?: ReleasePublication },
): void {
  const version = tagVersion(tag);
  const names = readdirSync(dir);
  const builds = names
    .filter((name) => name.endsWith("-desktop-build.json"))
    .sort()
    .map((name) => readBuild(dir, name, version));
  const packages = names.filter((name) => /\.(dmg|AppImage|deb|app\.tar\.gz)$/.test(name)).sort();
  if (builds.length === 0 && packages.length === 0) return;
  validateAssets(
    expectedAssets(
      version,
      [],
      builds.map((build) => build.target),
    ),
    [...packages, ...builds.map((build) => `${build.target}-desktop-build.json`)],
  );
  const raw: unknown = JSON.parse(readFileSync(join(dir, "upgrade-manifest.json"), "utf8"));
  const manifest = ManifestSchema.parse(raw);
  const artifacts = packages.map((name) => {
    const build = builds.find((candidate) => name.startsWith(`${candidate.target}-`));
    if (build === undefined) throw new Error("desktop package has no build identity");
    const [platform, arch] = build.target.split("-");
    const daemon = manifest.assets.find((asset) => asset.platform === platform && asset.arch === arch);
    if (manifest.version !== version || daemon?.buildId !== build.buildId || daemon.assetsHash !== build.assetsHash) {
      throw new Error("desktop and daemon release build identities differ");
    }
    const bytes = readFileSync(join(dir, name));
    if (bytes.length === 0) throw new Error("desktop package is empty");
    return { name, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), ...build };
  });
  const updater = desktopUpdaterFiles(dir, tag, artifacts, signer);
  const bytes = new TextEncoder().encode(`${JSON.stringify({ schema: 1, version, tag, artifacts }, null, 2)}\n`);
  signedFile(dir, "desktop-release.json.sig", bytes, signer);
  writeFileSync(join(dir, "desktop-release.json"), bytes, { flag: "wx" });
  for (const artifact of artifacts.filter((entry) => entry.name.endsWith(".deb"))) {
    signedFile(dir, `${artifact.name}.sig.json`, readFileSync(join(dir, artifact.name)), signer);
  }
  writeDesktopUpdater(dir, updater);
}

if (import.meta.main) {
  const [dir, target, info] = process.argv.slice(2);
  if (dir === undefined || target === undefined || info === undefined || process.argv.length !== 5) {
    throw new Error("usage: bun scripts/desktop-artifacts.ts <release-dir> <target> <build-info>");
  }
  writeDesktopBuild(dir, target, info);
}
