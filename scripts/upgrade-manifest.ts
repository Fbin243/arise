import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { computeBuildId } from "../packages/server/src/upgrade/build-id.ts";
import { buildIdentity } from "../packages/server/src/upgrade/identity.ts";
import {
  MANIFEST_FILE,
  type Manifest,
  type ManifestAsset,
  SIGNATURE_FILE,
  UPGRADE_PROTOCOL_VERSION,
  manifestChannel,
  serializeManifest,
  verifyManifest,
} from "../packages/server/src/upgrade/metadata.ts";
import { publicKeyOf, signManifest } from "../packages/server/src/upgrade/signing.ts";
import { tagVersion } from "./release.ts";

export const BUILD_INFO_FILE = "build-info.json";

interface BuildInfo {
  version: string;
  assetsHash: string;
  buildId: string;
}

function parseBuildInfo(text: string): BuildInfo {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== "object" || raw === null) throw new Error("build-info.json is not an object");
  const field = (name: string): string => {
    const value = Object.entries(raw).find(([key]) => key === name)?.[1];
    if (typeof value !== "string" || value === "") throw new Error(`build-info.json is missing ${name}`);
    return value;
  };
  return { version: field("version"), assetsHash: field("assetsHash"), buildId: field("buildId") };
}

export function buildInfoJson(version: string, assetsHash: string): string {
  return `${JSON.stringify({ version, assetsHash, buildId: computeBuildId(version, assetsHash) }, null, 2)}\n`;
}

export function parseAssetName(name: string, version: string): { platform: "darwin" | "linux"; arch: "arm64" | "x64" } | undefined {
  const match = /^arise-(.+)-(darwin|linux)-(arm64|x64)\.tar\.gz$/.exec(name);
  if (match === null || match[1] !== version) return undefined;
  const platform = match[2] === "darwin" ? "darwin" : "linux";
  const arch = match[3] === "arm64" ? "arm64" : "x64";
  return { platform, arch };
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function member(archive: string, path: string): Uint8Array {
  const result = Bun.spawnSync(["tar", "-xzOf", archive, path], { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`${archive} does not contain ${path}`);
  return new Uint8Array(result.stdout);
}

export function assetEntry(dir: string, name: string, version: string): ManifestAsset {
  const target = parseAssetName(name, version);
  if (target === undefined) throw new Error(`${name} is not a ${version} CLI archive`);
  const file = join(dir, name);
  const bytes = readFileSync(file);
  const stem = name.slice(0, -".tar.gz".length);
  const info = parseBuildInfo(new TextDecoder().decode(member(file, `${stem}/${BUILD_INFO_FILE}`)));
  if (info.version !== version) throw new Error(`${name} was built for ${info.version}`);
  if (info.buildId !== computeBuildId(info.version, info.assetsHash)) throw new Error(`${name} build id does not match its assets`);
  return {
    name,
    ...target,
    size: bytes.byteLength,
    sha256: sha256(bytes),
    binarySha256: sha256(member(file, `${stem}/arise`)),
    buildId: info.buildId,
    assetsHash: info.assetsHash,
  };
}

export function buildManifest(dir: string, tag: string): Manifest {
  const version = tagVersion(tag);
  const names = readdirSync(dir)
    .filter((name) => name.endsWith(".tar.gz") && name.startsWith("arise-"))
    .sort();
  const identity = buildIdentity(undefined, version);
  return {
    schema: 1,
    protocol: UPGRADE_PROTOCOL_VERSION,
    minUpdaterProtocol: UPGRADE_PROTOCOL_VERSION,
    version,
    channel: manifestChannel(version),
    tag,
    apiVersion: identity.apiVersion,
    configVersion: identity.configVersion,
    schemaIndex: identity.schemaIndex,
    assets: names.map((name) => assetEntry(dir, name, version)),
  };
}

export type ReleaseResult = { signed: true; keyId: string } | { signed: false; reason: string };

export function writeSignedManifest(dir: string, tag: string, privateKeyPem: string | undefined, keyId: string | undefined): ReleaseResult {
  if (privateKeyPem === undefined || privateKeyPem === "" || keyId === undefined || keyId === "") {
    return { signed: false, reason: "no release signing key configured; the release will not be upgradable from a running daemon" };
  }
  const manifest = buildManifest(dir, tag);
  const bytes = serializeManifest(manifest);
  const signature = signManifest(bytes, privateKeyPem, keyId);
  const check = verifyManifest(bytes, signature, [publicKeyOf(privateKeyPem, keyId)], {
    version: manifest.version,
    channel: manifest.channel,
  });
  if (!check.ok) throw new Error(`signed manifest does not verify: ${check.message}`);
  writeFileSync(join(dir, MANIFEST_FILE), bytes);
  writeFileSync(join(dir, SIGNATURE_FILE), signature);
  return { signed: true, keyId };
}

export function releaseDirReady(dir: string): boolean {
  return existsSync(dir) && readdirSync(dir).some((name) => name.endsWith(".tar.gz"));
}

if (import.meta.main && process.argv[2] === "release") {
  const dir = process.argv[3] ?? "release";
  const tag = process.argv[4] ?? "";
  if (!releaseDirReady(dir)) throw new Error(`no CLI archives in ${dir}`);
  const result = writeSignedManifest(dir, tag, Bun.env["ARISE_RELEASE_SIGNING_KEY"], Bun.env["ARISE_RELEASE_KEY_ID"]);
  if (result.signed) console.log(`signed ${MANIFEST_FILE} with ${result.keyId}`);
  else console.warn(`::warning::${result.reason}`);
}
