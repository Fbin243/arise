import { expect, test } from "bun:test";
import { createPublicKey } from "node:crypto";
import { verifyManifest } from "./metadata.js";
import { generateSigningKey, signManifest } from "./signing.js";
import { TRUSTED_RELEASE_KEYS } from "./trust.js";

test("the bootstrap pins exactly the approved production Ed25519 public key", () => {
  expect(TRUSTED_RELEASE_KEYS).toEqual([
    {
      keyId: "arise-release-20261201T033543212Z",
      publicKey: "MCowBQYDK2VwAyEAJE4w1U49h/8gua4iyG/Q24qPJKutoGq31CXnd2rDAuI=",
    },
  ]);
  for (const key of TRUSTED_RELEASE_KEYS) {
    const object = createPublicKey({ key: Buffer.from(key.publicKey, "base64"), format: "der", type: "spki" });
    expect(object.asymmetricKeyType).toBe("ed25519");
    expect(object.export({ format: "der", type: "spki" }).toString("base64")).toBe(key.publicKey);
  }
});

test("production trust rejects fixture signatures even when they claim the approved key id", () => {
  const fixture = generateSigningKey("fixture-only");
  const bytes = new TextEncoder().encode("{}");
  const signature = signManifest(bytes, fixture.privateKeyPem, "arise-release-20261201T033543212Z");
  expect(verifyManifest(bytes, signature, TRUSTED_RELEASE_KEYS)).toMatchObject({ ok: false, code: "bad-signature" });
  expect(verifyManifest(bytes, signManifest(bytes, fixture.privateKeyPem, fixture.trusted.keyId), TRUSTED_RELEASE_KEYS)).toMatchObject({
    ok: false,
    code: "unknown-key",
  });
  expect(verifyManifest(bytes, signature, [])).toMatchObject({ ok: false, code: "unknown-key" });
});
