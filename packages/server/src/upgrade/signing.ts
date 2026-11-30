import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import type { TrustedKey } from "./trust.js";

export function signManifest(bytes: Uint8Array, privateKeyPem: string, keyId: string): string {
  const signature = sign(null, bytes, createPrivateKey(privateKeyPem)).toString("base64");
  return `${JSON.stringify({ keyId, algorithm: "ed25519", signature })}\n`;
}

export function publicKeyOf(privateKeyPem: string, keyId: string): TrustedKey {
  const der = createPublicKey(createPrivateKey(privateKeyPem)).export({ format: "der", type: "spki" });
  return { keyId, publicKey: Buffer.from(der).toString("base64") };
}

export function generateSigningKey(keyId: string): { privateKeyPem: string; trusted: TrustedKey } {
  const { privateKey } = generateKeyPairSync("ed25519");
  const privateKeyPem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  return { privateKeyPem, trusted: publicKeyOf(privateKeyPem, keyId) };
}
