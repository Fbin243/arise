import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MANIFEST_FILE, SIGNATURE_FILE, verifyManifest } from "../packages/server/src/upgrade/metadata.ts";
import { generateSigningKey } from "../packages/server/src/upgrade/signing.ts";
import { assetEntry, buildInfoJson, buildManifest, parseAssetName, releaseDirReady, writeSignedManifest } from "./upgrade-manifest.ts";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function archive(dir: string, version: string, target: string, info = buildInfoJson(version, "assets-1")): string {
  const stem = `arise-${version}-${target}`;
  const staging = join(dir, "staging", stem);
  mkdirSync(staging, { recursive: true });
  writeFileSync(join(staging, "arise"), `binary ${target}`);
  writeFileSync(join(staging, "build-info.json"), info);
  const name = `${stem}.tar.gz`;
  const packed = Bun.spawnSync(["tar", "-czf", join(dir, name), "-C", join(dir, "staging"), stem]);
  expect(packed.exitCode).toBe(0);
  return name;
}

function release(version = "1.2.0"): string {
  const dir = mkdtempSync(join(tmpdir(), "arise-manifest-"));
  dirs.push(dir);
  archive(dir, version, "darwin-arm64");
  archive(dir, version, "linux-x64");
  writeFileSync(join(dir, "arise-notes.txt"), "ignored");
  return dir;
}

describe("upgrade manifest generation", () => {
  test("parses archive names for exactly the release version", () => {
    expect(parseAssetName("arise-1.2.0-darwin-arm64.tar.gz", "1.2.0")).toEqual({ platform: "darwin", arch: "arm64" });
    expect(parseAssetName("arise-1.2.0-linux-x64.tar.gz", "1.2.0")).toEqual({ platform: "linux", arch: "x64" });
    expect(parseAssetName("arise-1.2.1-linux-x64.tar.gz", "1.2.0")).toBeUndefined();
    expect(parseAssetName("Arise_1.2.0.dmg", "1.2.0")).toBeUndefined();
  });

  test("builds a deterministic manifest from the archives", () => {
    const dir = release();
    const a = buildManifest(dir, "v1.2.0");
    const b = buildManifest(dir, "v1.2.0");
    expect(a).toEqual(b);
    expect(a.channel).toBe("stable");
    expect(a.assets.map((asset) => asset.name)).toEqual(["arise-1.2.0-darwin-arm64.tar.gz", "arise-1.2.0-linux-x64.tar.gz"]);
    expect(a.assets[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(a.assets[0]?.binarySha256).not.toBe(a.assets[0]?.sha256);
  });

  test("marks release candidates as prerelease", () => {
    const dir = release("1.3.0-rc.1");
    expect(buildManifest(dir, "v1.3.0-rc.1").channel).toBe("prerelease");
  });

  test("rejects archives built for another version or with a forged build id", () => {
    const dir = release();
    archive(dir, "1.2.0", "linux-arm64", buildInfoJson("9.9.9", "assets-1"));
    expect(() => assetEntry(dir, "arise-1.2.0-linux-arm64.tar.gz", "1.2.0")).toThrow("built for 9.9.9");
    const forged = JSON.stringify({ version: "1.2.0", assetsHash: "x", buildId: "deadbeefdeadbeef" });
    archive(dir, "1.2.0", "linux-arm64", forged);
    expect(() => assetEntry(dir, "arise-1.2.0-linux-arm64.tar.gz", "1.2.0")).toThrow("build id");
    expect(() => assetEntry(dir, "arise-notes.txt", "1.2.0")).toThrow("not a 1.2.0 CLI archive");
  });

  test("rejects a tag that is not a release tag", () => {
    expect(() => buildManifest(release(), "1.2.0")).toThrow("must look like");
  });

  test("signs and verifies the manifest, and refuses to sign without a key", () => {
    const dir = release();
    const key = generateSigningKey("release-test");
    expect(writeSignedManifest(dir, "v1.2.0", key.privateKeyPem, "release-test")).toEqual({ signed: true, keyId: "release-test" });
    const bytes = readFileSync(join(dir, MANIFEST_FILE));
    const result = verifyManifest(bytes, readFileSync(join(dir, SIGNATURE_FILE), "utf8"), [key.trusted], { version: "1.2.0" });
    expect(result.ok).toBe(true);
    const fresh = release();
    expect(writeSignedManifest(fresh, "v1.2.0", undefined, undefined)).toMatchObject({ signed: false });
    expect(writeSignedManifest(fresh, "v1.2.0", key.privateKeyPem, "")).toMatchObject({ signed: false });
    expect(releaseDirReady(fresh)).toBe(true);
    expect(releaseDirReady(join(fresh, "missing"))).toBe(false);
  });
});
