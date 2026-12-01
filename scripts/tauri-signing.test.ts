import { expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { generateSigningKey } from "../packages/server/src/upgrade/signing.ts";
import { TRUSTED_RELEASE_KEYS } from "../packages/server/src/upgrade/trust.ts";
import { signTauriArtifact, tauriPublicKey, verifyTauriArtifact } from "./tauri-signing.ts";

test("produces prehashed minisign envelopes from the existing protected Ed25519 signer", () => {
  const key = generateSigningKey("updater-fixture");
  const bytes = Buffer.from("actual updater artifact bytes");
  const publicKey = tauriPublicKey(key.trusted.publicKey);
  const signature = signTauriArtifact(bytes, key.privateKeyPem);
  expect(verifyTauriArtifact(bytes, signature, publicKey)).toBe(true);
  expect(verifyTauriArtifact(Buffer.from("different bytes"), signature, publicKey)).toBe(false);
  expect(verifyTauriArtifact(bytes, signature, tauriPublicKey(generateSigningKey("wrong").trusted.publicKey))).toBe(false);
  const lines = Buffer.from(signature, "base64").toString().trimEnd().split("\n");
  const packet = Buffer.from(lines[1] ?? "", "base64");
  expect(packet.subarray(0, 2).toString()).toBe("ED");
  expect(packet).toHaveLength(74);
  expect(tauriPublicKey(key.trusted.publicKey)).toBe(publicKey);
});

test("matches the upstream minisign-verify prehashed interoperability vector", () => {
  const publicKey = Buffer.from(
    "untrusted comment: minisign public key E7620F1842B4E81F\nRWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3\n",
  ).toString("base64");
  const signature = Buffer.from(
    "untrusted comment: signature from minisign secret key\nRUQf6LRCGA9i559r3g7V1qNyJDApGip8MfqcadIgT9CuhV3EMhHoN1mGTkUidF/z7SrlQgXdy8ofjb7bNJJylDOocrCo8KLzZwo=\ntrusted comment: timestamp:1556193335\tfile:test\ny/rUw2y8/hOUYjZU71eHp/Wo1KZ40fGy2VJEDl34XMJM+TX48Ss/17u3IvIfbVR1FkZZSNCisQbuQY+bHwhEBg==\n",
  ).toString("base64");
  expect(verifyTauriArtifact(Buffer.from("test"), signature, publicKey)).toBe(true);
  expect(verifyTauriArtifact(Buffer.from("Test"), signature, publicKey)).toBe(false);
});

test("rejects malformed signatures, legacy algorithms and tampered trusted comments", () => {
  const key = generateSigningKey("fixture");
  const publicKey = tauriPublicKey(key.trusted.publicKey);
  const bytes = Buffer.from("test");
  const signature = signTauriArtifact(bytes, key.privateKeyPem);
  const text = Buffer.from(signature, "base64").toString();
  for (const changed of ["", "invalid", text.replace("artifact", "changed"), text.split("\n").slice(0, 3).join("\n")]) {
    expect(verifyTauriArtifact(bytes, Buffer.from(changed).toString("base64"), publicKey)).toBe(false);
  }
  const lines = text.split("\n");
  const packet = Buffer.from(lines[1] ?? "", "base64");
  packet[1] = "d".charCodeAt(0);
  lines[1] = packet.toString("base64");
  expect(verifyTauriArtifact(bytes, Buffer.from(lines.join("\n")).toString("base64"), publicKey)).toBe(false);
  expect(verifyTauriArtifact(bytes, signature, "invalid")).toBe(false);
});

test("the updater public identity derives from an existing active release pin, not a new unapproved key", () => {
  const pin = TRUSTED_RELEASE_KEYS.find((key) => !key.revoked);
  expect(pin).toBeDefined();
  const encoded = tauriPublicKey(pin?.publicKey ?? "");
  expect(Buffer.from(encoded, "base64").toString()).toStartWith("untrusted comment: ");
  const wrong = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey.export({ type: "spki", format: "der" });
  expect(() => tauriPublicKey(wrong.toString("base64"))).toThrow("Ed25519");
});
