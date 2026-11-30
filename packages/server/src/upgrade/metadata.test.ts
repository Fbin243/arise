import { describe, expect, test } from "bun:test";
import { manifestChannel, selectAsset, serializeManifest, verifyManifest } from "./metadata.js";
import { generateSigningKey, publicKeyOf, signManifest } from "./signing.js";
import { sampleManifest, signedFixture } from "./test-support.js";

describe("verifyManifest", () => {
  test("accepts a manifest signed by a trusted key", () => {
    const f = signedFixture();
    const result = verifyManifest(f.bytes, f.signature, f.keys, { version: "1.1.0", channel: "stable" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(selectAsset(result.manifest, "darwin", "arm64")?.name).toBe("arise-1.1.0-darwin-arm64.tar.gz");
  });

  test("rejects tampered metadata", () => {
    const f = signedFixture();
    const tampered = new TextEncoder().encode(new TextDecoder().decode(f.bytes).replace("1024", "2048"));
    expect(verifyManifest(tampered, f.signature, f.keys)).toMatchObject({ ok: false, code: "bad-signature" });
  });

  test("rejects a key this build does not trust", () => {
    const f = signedFixture();
    const other = generateSigningKey("other");
    const forged = signManifest(f.bytes, other.privateKeyPem, "other");
    expect(verifyManifest(f.bytes, forged, f.keys)).toMatchObject({ ok: false, code: "unknown-key" });
    expect(verifyManifest(f.bytes, f.signature, [])).toMatchObject({ ok: false, code: "unknown-key" });
  });

  test("rejects a signature made by another key under a trusted id", () => {
    const f = signedFixture();
    const other = generateSigningKey("test-key");
    const forged = signManifest(f.bytes, other.privateKeyPem, "test-key");
    expect(verifyManifest(f.bytes, forged, f.keys)).toMatchObject({ ok: false, code: "bad-signature" });
  });

  test("rejects revoked keys and malformed signature documents", () => {
    const f = signedFixture();
    const revoked = f.keys.map((key) => ({ ...key, revoked: true }));
    expect(verifyManifest(f.bytes, f.signature, revoked)).toMatchObject({ ok: false, code: "revoked-key" });
    expect(verifyManifest(f.bytes, "not json", f.keys)).toMatchObject({ ok: false, code: "malformed-signature" });
    expect(verifyManifest(f.bytes, "{}", f.keys)).toMatchObject({ ok: false, code: "malformed-signature" });
  });

  test("rejects an unparseable public key as a bad signature", () => {
    const f = signedFixture();
    const broken = f.keys.map((key) => ({ ...key, publicKey: "AAAA" }));
    expect(verifyManifest(f.bytes, f.signature, broken)).toMatchObject({ ok: false, code: "bad-signature" });
  });

  test("rejects structurally invalid or inconsistent manifests even when signed", () => {
    const empty = new TextEncoder().encode(JSON.stringify(sampleManifest({ assets: [] })));
    const emptyKey = generateSigningKey("e");
    expect(verifyManifest(empty, signManifest(empty, emptyKey.privateKeyPem, "e"), [emptyKey.trusted])).toMatchObject({
      ok: false,
      code: "malformed-manifest",
    });
    const raw = new TextEncoder().encode("{}");
    const key = generateSigningKey("k");
    expect(verifyManifest(raw, signManifest(raw, key.privateKeyPem, "k"), [key.trusted])).toMatchObject({ code: "malformed-manifest" });
    const wrongTag = signedFixture(sampleManifest({ tag: "v9.9.9" }));
    expect(verifyManifest(wrongTag.bytes, wrongTag.signature, wrongTag.keys)).toMatchObject({ code: "identity-mismatch" });
    const wrongChannel = signedFixture(sampleManifest({ channel: "prerelease" }));
    expect(verifyManifest(wrongChannel.bytes, wrongChannel.signature, wrongChannel.keys)).toMatchObject({ code: "identity-mismatch" });
  });

  test("checks the expected version and channel", () => {
    const f = signedFixture();
    expect(verifyManifest(f.bytes, f.signature, f.keys, { version: "1.2.0" })).toMatchObject({ code: "identity-mismatch" });
    expect(verifyManifest(f.bytes, f.signature, f.keys, { channel: "prerelease" })).toMatchObject({ code: "identity-mismatch" });
  });

  test("rejects duplicate assets and platforms", () => {
    const base = sampleManifest();
    const first = base.assets[0];
    if (first === undefined) throw new Error("fixture");
    const dupName = signedFixture(sampleManifest({ assets: [first, first] }));
    expect(verifyManifest(dupName.bytes, dupName.signature, dupName.keys)).toMatchObject({ code: "duplicate-asset" });
    const dupPlatform = signedFixture(sampleManifest({ assets: [first, { ...first, name: "other.tar.gz" }] }));
    expect(verifyManifest(dupPlatform.bytes, dupPlatform.signature, dupPlatform.keys)).toMatchObject({ code: "duplicate-asset" });
  });

  test("requires an updater new enough for the release", () => {
    const f = signedFixture(sampleManifest({ minUpdaterProtocol: 2 }));
    expect(verifyManifest(f.bytes, f.signature, f.keys)).toMatchObject({ code: "updater-too-old" });
  });
});

describe("manifest helpers", () => {
  test("derive the channel from the version", () => {
    expect(manifestChannel("1.0.0")).toBe("stable");
    expect(manifestChannel("1.0.0-rc.2")).toBe("prerelease");
  });

  test("serialization is deterministic and ordered", () => {
    const a = serializeManifest(sampleManifest());
    const b = serializeManifest(JSON.parse(new TextDecoder().decode(a)));
    expect(new TextDecoder().decode(a)).toBe(new TextDecoder().decode(b));
    expect(new TextDecoder().decode(a).endsWith("\n")).toBe(true);
  });

  test("selects assets by platform and arch", () => {
    const manifest = sampleManifest();
    expect(selectAsset(manifest, "linux", "x64")).toBeUndefined();
    expect(publicKeyOf(generateSigningKey("x").privateKeyPem, "x").keyId).toBe("x");
  });
});
