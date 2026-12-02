import { createPrivateKey } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { MANIFEST_FILE, SIGNATURE_FILE } from "../packages/server/src/upgrade/metadata.ts";
import { publicKeyOf } from "../packages/server/src/upgrade/signing.ts";
import { TRUSTED_RELEASE_KEYS, type TrustedKey } from "../packages/server/src/upgrade/trust.ts";
import { type ReleaseSigningEnv, releaseSigningEnv } from "./release-signing-env.ts";
import { releaseDirReady, writeSignedManifest } from "./upgrade-manifest.ts";
import { signDesktopArtifacts } from "./desktop-artifacts.ts";
import { releasePublication } from "./release-publication.ts";

export function validateReleaseSigner(env: ReleaseSigningEnv, trusted: readonly TrustedKey[]): { privateKey: string; keyId: string } {
  const { privateKey, keyId, publicKey } = env;
  if (!privateKey || !keyId || !publicKey) throw new Error("release signing requires a private key, key id and pinned public metadata");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(keyId)) throw new Error("release signing key id is invalid");
  const matches = trusted.filter((key) => key.keyId === keyId);
  const pinned = matches[0];
  if (matches.length !== 1 || pinned === undefined || pinned.revoked || pinned.publicKey !== publicKey) {
    throw new Error("release signing metadata does not match one active compiled trust pin");
  }
  try {
    if (createPrivateKey(privateKey).asymmetricKeyType !== "ed25519") throw new Error("wrong algorithm");
    if (publicKeyOf(privateKey, keyId).publicKey !== pinned.publicKey) throw new Error("key mismatch");
  } catch {
    throw new Error("release signing private key does not match the pinned public key");
  }
  return { privateKey, keyId };
}

export function signRelease(dir: string, tag: string, env: ReleaseSigningEnv, trusted: readonly TrustedKey[]): void {
  const signer = validateReleaseSigner(env, trusted);
  if (!releaseDirReady(dir)) throw new Error("release signing requires CLI archives");
  if ([MANIFEST_FILE, SIGNATURE_FILE].some((name) => existsSync(join(dir, name)))) {
    throw new Error("release signing refuses preexisting manifest or signature");
  }
  const publication = readdirSync(dir).some((name) => name.endsWith("-desktop-build.json")) ? releasePublication(tag) : undefined;
  const result = writeSignedManifest(dir, tag, signer.privateKey, signer.keyId);
  if (!result.signed) throw new Error("release signing did not produce a signature");
  signDesktopArtifacts(dir, tag, { ...signer, repository: env.repository, publication });
}

if (import.meta.main) {
  try {
    signRelease(process.argv[2] ?? "release", process.argv[3] ?? "", releaseSigningEnv(), TRUSTED_RELEASE_KEYS);
    console.log("release manifest signed against compiled trust metadata");
  } catch {
    console.error("release signing failed; verify protected signing configuration, compiled trust metadata and clean release artifacts");
    process.exitCode = 1;
  }
}
