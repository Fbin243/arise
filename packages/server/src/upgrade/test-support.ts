import { type Manifest, serializeManifest } from "./metadata.js";
import { generateSigningKey, signManifest } from "./signing.js";
import type { TrustedKey } from "./trust.js";

export function sampleManifest(overrides: Partial<Manifest> = {}): Manifest {
  return {
    schema: 1,
    protocol: 1,
    minUpdaterProtocol: 1,
    version: "1.1.0",
    channel: "stable",
    tag: "v1.1.0",
    apiVersion: 1,
    configVersion: 1,
    schemaIndex: 99,
    assets: [
      {
        name: "arise-1.1.0-darwin-arm64.tar.gz",
        platform: "darwin",
        arch: "arm64",
        size: 1024,
        sha256: "a".repeat(64),
        binarySha256: "b".repeat(64),
        buildId: "0123456789abcdef",
        assetsHash: "fedcba9876543210",
      },
    ],
    ...overrides,
  };
}

export interface SignedFixture {
  bytes: Uint8Array;
  signature: string;
  keys: TrustedKey[];
  privateKeyPem: string;
}

export function signedFixture(manifest: Manifest = sampleManifest(), keyId = "test-key"): SignedFixture {
  const key = generateSigningKey(keyId);
  const bytes = serializeManifest(manifest);
  return { bytes, signature: signManifest(bytes, key.privateKeyPem, keyId), keys: [key.trusted], privateKeyPem: key.privateKeyPem };
}
