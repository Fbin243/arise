import { type KeyObject, createPublicKey, verify } from "node:crypto";
import semver from "semver";
import { z } from "zod";
import type { TrustedKey } from "./trust.js";

export const UPGRADE_PROTOCOL_VERSION = 1;
export const MANIFEST_FILE = "upgrade-manifest.json";
export const SIGNATURE_FILE = "upgrade-manifest.json.sig";

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

export const AssetSchema = z.strictObject({
  name: z.string().regex(/^[A-Za-z0-9._-]+$/),
  platform: z.enum(["darwin", "linux"]),
  arch: z.enum(["arm64", "x64"]),
  size: z.number().int().positive(),
  sha256: Sha256,
  binarySha256: Sha256,
  buildId: z.string().min(1),
  assetsHash: z.string().min(1),
});

export const ManifestSchema = z.strictObject({
  schema: z.literal(1),
  protocol: z.number().int().positive(),
  minUpdaterProtocol: z.number().int().positive(),
  version: z.string().refine((value) => semver.valid(value) === value),
  channel: z.enum(["stable", "prerelease"]),
  tag: z.string(),
  apiVersion: z.number().int().positive(),
  configVersion: z.number().int().positive(),
  schemaIndex: z.number().int().nonnegative(),
  assets: z.array(AssetSchema).min(1),
});

export type Channel = "stable" | "prerelease";
export type Manifest = z.infer<typeof ManifestSchema>;
export type ManifestAsset = z.infer<typeof AssetSchema>;

const SignatureSchema = z.strictObject({
  keyId: z.string().min(1),
  algorithm: z.literal("ed25519"),
  signature: z.string().min(1),
});

export type VerifyFailure =
  | "malformed-signature"
  | "unknown-key"
  | "revoked-key"
  | "bad-signature"
  | "malformed-manifest"
  | "identity-mismatch"
  | "duplicate-asset"
  | "updater-too-old";

export type Verified = { ok: true; manifest: Manifest } | { ok: false; code: VerifyFailure; message: string };

export interface Expectation {
  version?: string;
  channel?: Channel;
}

function fail(code: VerifyFailure, message: string): Verified {
  return { ok: false, code, message };
}

export function manifestChannel(version: string): Channel {
  return semver.prerelease(version) === null ? "stable" : "prerelease";
}

function publicKey(key: TrustedKey): KeyObject | undefined {
  try {
    return createPublicKey({ key: Buffer.from(key.publicKey, "base64"), format: "der", type: "spki" });
  } catch {
    return undefined;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function checkSignature(bytes: Uint8Array, signatureText: string, keys: readonly TrustedKey[]): Verified | undefined {
  const parsed = SignatureSchema.safeParse(parseJson(signatureText));
  if (!parsed.success) return fail("malformed-signature", "signature file is not a valid ed25519 signature document");
  const key = keys.find((candidate) => candidate.keyId === parsed.data.keyId);
  if (key === undefined) return fail("unknown-key", `signing key ${parsed.data.keyId} is not trusted by this build`);
  if (key.revoked === true) return fail("revoked-key", `signing key ${parsed.data.keyId} has been revoked`);
  const object = publicKey(key);
  const valid = object !== undefined && verify(null, bytes, object, Buffer.from(parsed.data.signature, "base64"));
  return valid ? undefined : fail("bad-signature", "release manifest signature does not verify");
}

function checkManifest(manifest: Manifest, expect: Expectation): Verified | undefined {
  if (manifest.tag !== `v${manifest.version}`) return fail("identity-mismatch", "manifest tag does not match its version");
  if (manifest.channel !== manifestChannel(manifest.version))
    return fail("identity-mismatch", "manifest channel does not match its version");
  if (expect.version !== undefined && manifest.version !== expect.version)
    return fail("identity-mismatch", "manifest is for another version");
  if (expect.channel !== undefined && manifest.channel !== expect.channel)
    return fail("identity-mismatch", "manifest is for another channel");
  if (new Set(manifest.assets.map((asset) => asset.name)).size !== manifest.assets.length)
    return fail("duplicate-asset", "manifest lists an asset twice");
  const platforms = manifest.assets.map((asset) => `${asset.platform}-${asset.arch}`);
  if (new Set(platforms).size !== platforms.length) return fail("duplicate-asset", "manifest lists a platform twice");
  if (manifest.minUpdaterProtocol > UPGRADE_PROTOCOL_VERSION)
    return fail("updater-too-old", "this installation must be upgraded manually first");
  return undefined;
}

export function verifyManifest(bytes: Uint8Array, signatureText: string, keys: readonly TrustedKey[], expect: Expectation = {}): Verified {
  const rejected = checkSignature(bytes, signatureText, keys);
  if (rejected !== undefined) return rejected;
  const parsed = ManifestSchema.safeParse(parseJson(new TextDecoder().decode(bytes)));
  if (!parsed.success) return fail("malformed-manifest", parsed.error.issues[0]?.message ?? "manifest is invalid");
  return checkManifest(parsed.data, expect) ?? { ok: true, manifest: parsed.data };
}

export function selectAsset(manifest: Manifest, platform: string, arch: string): ManifestAsset | undefined {
  return manifest.assets.find((asset) => asset.platform === platform && asset.arch === arch);
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, entry]) => [key, sorted(entry)]),
  );
}

export function serializeManifest(manifest: Manifest): Uint8Array {
  const valid = ManifestSchema.parse(manifest);
  const ordered = { ...valid, assets: [...valid.assets].sort((a, b) => (a.name < b.name ? -1 : 1)) };
  return new TextEncoder().encode(`${JSON.stringify(sorted(ordered), null, 2)}\n`);
}
