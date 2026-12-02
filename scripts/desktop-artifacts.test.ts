import { afterEach, expect, test } from "bun:test";
import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateSigningKey } from "../packages/server/src/upgrade/signing.ts";
import { sampleManifest } from "../packages/server/src/upgrade/test-support.ts";
import { signDesktopArtifacts, writeDesktopBuild } from "./desktop-artifacts.ts";
import { expectedAssets } from "./release-config.ts";
import { tauriPublicKey, verifyTauriArtifact } from "./tauri-signing.ts";
import { buildInfoJson } from "./upgrade-manifest.ts";

const dirs: string[] = [];
const key = generateSigningKey("desktop-fixture");
const publication = { notes: "## Changed\n\nPreserve running work during updates.", publishedAt: "2026-12-02T08:09:10.123Z" };
const signer = { privateKey: key.privateKeyPem, keyId: key.trusted.keyId, repository: "fixture/releases", publication };
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing fixture value");
  return value;
}

function fixture(targets = ["darwin-arm64", "linux-x64", "linux-arm64"], version = "1.2.0") {
  const dir = mkdtempSync(join(tmpdir(), "arise-desktop-signing-"));
  dirs.push(dir);
  const infoFile = join(dir, "build-info.json");
  const info: { buildId: string; assetsHash: string } = JSON.parse(buildInfoJson(version, "fixture-assets"));
  writeFileSync(infoFile, buildInfoJson(version, "fixture-assets"));
  for (const target of targets) writeDesktopBuild(dir, target, infoFile);
  const packages = expectedAssets(version, [], targets).filter((name) => !name.endsWith(".json"));
  for (const name of packages) writeFileSync(join(dir, name), `fixture:${name}`);
  const assets = targets.map((target) => {
    const [platform, arch] = target.split("-");
    return {
      ...required(sampleManifest().assets[0]),
      platform: platform === "darwin" ? ("darwin" as const) : ("linux" as const),
      arch: arch === "arm64" ? ("arm64" as const) : ("x64" as const),
      name: `arise-${version}-${target}.tar.gz`,
      buildId: info.buildId,
      assetsHash: info.assetsHash,
    };
  });
  writeFileSync(join(dir, "upgrade-manifest.json"), JSON.stringify(sampleManifest({ version, tag: `v${version}`, assets })));
  return { dir, packages, info, infoFile };
}

function authentic(bytes: Uint8Array, signature: string, publicKey: string = key.trusted.publicKey): boolean {
  const document: { signature: string; keyId: string; algorithm: string } = JSON.parse(signature);
  return (
    document.keyId === key.trusted.keyId &&
    document.algorithm === "ed25519" &&
    verify(
      null,
      bytes,
      createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" }),
      Buffer.from(document.signature, "base64"),
    )
  );
}

test("authenticates every enabled desktop package and its expected daemon identity", () => {
  const f = fixture();
  signDesktopArtifacts(f.dir, "v1.2.0", signer);
  const bytes = readFileSync(join(f.dir, "desktop-release.json"));
  const signature = readFileSync(join(f.dir, "desktop-release.json.sig"), "utf8");
  expect(authentic(bytes, signature)).toBe(true);
  const document: { version: string; artifacts: { name: string; buildId: string; sha256: string; size: number }[] } = JSON.parse(
    bytes.toString(),
  );
  expect(document.version).toBe("1.2.0");
  expect(document.artifacts.map((entry) => entry.name)).toEqual(f.packages.toSorted());
  for (const entry of document.artifacts) {
    const artifact = readFileSync(join(f.dir, entry.name));
    expect(entry).toMatchObject({
      buildId: f.info.buildId,
      size: artifact.length,
      sha256: createHash("sha256").update(artifact).digest("hex"),
    });
  }
  for (const name of f.packages.filter((entry) => entry.endsWith(".deb"))) {
    const artifact = readFileSync(join(f.dir, name));
    const detached = readFileSync(join(f.dir, `${name}.sig.json`), "utf8");
    expect(authentic(artifact, detached)).toBe(true);
    expect(authentic(Buffer.from("tampered"), detached)).toBe(false);
    expect(authentic(artifact, detached, generateSigningKey("wrong-key").trusted.publicKey)).toBe(false);
  }
  expect(authentic(Buffer.concat([bytes, Buffer.from(" ")]), signature)).toBe(false);
  expect(() => signDesktopArtifacts(f.dir, "v1.2.0", signer)).toThrow();
});

test("signs the final normalized Debian bytes, not a pre-normalization package", () => {
  const f = fixture(["linux-x64"], "1.2.0-rc.1");
  const name = required(f.packages.find((entry) => entry.endsWith(".deb")));
  const before = readFileSync(join(f.dir, name));
  writeFileSync(join(f.dir, name), "normalized fixture: 1.2.0~rc.1");
  signDesktopArtifacts(f.dir, "v1.2.0-rc.1", signer);
  const signature = readFileSync(join(f.dir, `${name}.sig.json`), "utf8");
  expect(authentic(readFileSync(join(f.dir, name)), signature)).toBe(true);
  expect(authentic(before, signature)).toBe(false);
  const updaterSignature = readFileSync(join(f.dir, `${name}.sig`), "utf8");
  expect(verifyTauriArtifact(readFileSync(join(f.dir, name)), updaterSignature, tauriPublicKey(key.trusted.publicKey))).toBe(true);
  expect(verifyTauriArtifact(before, updaterSignature, tauriPublicKey(key.trusted.publicKey))).toBe(false);
});

test("updater metadata authenticates complete target and daemon-build bindings", () => {
  const f = fixture();
  signDesktopArtifacts(f.dir, "v1.2.0", signer);
  const bytes = readFileSync(join(f.dir, "latest.json"));
  expect(authentic(bytes, readFileSync(join(f.dir, "latest.json.sig.json"), "utf8"))).toBe(true);
  const manifest: { platforms: Record<string, { buildId: string; assetsHash: string; url: string; signature: string }> } = JSON.parse(
    bytes.toString(),
  );
  expect(manifest).toMatchObject({ notes: publication.notes, pub_date: publication.publishedAt });
  const detached = readFileSync(join(f.dir, "latest.json.sig.json"), "utf8");
  expect(authentic(Buffer.from(bytes.toString().replace("Preserve running work", "Discard running work")), detached)).toBe(false);
  expect(authentic(Buffer.from(bytes.toString().replace(publication.publishedAt, "2026-12-03T08:09:10.123Z")), detached)).toBe(false);
  expect(Object.keys(manifest.platforms)).toHaveLength(5);
  for (const entry of Object.values(manifest.platforms)) {
    expect(entry).toMatchObject({ buildId: f.info.buildId, assetsHash: f.info.assetsHash });
    const name = required(new URL(entry.url).pathname.split("/").at(-1));
    expect(verifyTauriArtifact(readFileSync(join(f.dir, name)), entry.signature, tauriPublicKey(key.trusted.publicKey))).toBe(true);
  }
});

test("missing macOS updater archive or stale updater output prevents any desktop signature publication", () => {
  for (const failure of ["archive", "stale", "repository"]) {
    const f = fixture(["darwin-arm64"]);
    if (failure === "archive") rmSync(join(f.dir, required(f.packages.find((name) => name.endsWith(".app.tar.gz")))));
    if (failure === "stale") writeFileSync(join(f.dir, "latest.json"), "old");
    expect(() =>
      signDesktopArtifacts(f.dir, "v1.2.0", { ...signer, repository: failure === "repository" ? undefined : signer.repository }),
    ).toThrow();
    expect(existsSync(join(f.dir, "desktop-release.json.sig"))).toBe(false);
  }
});

test("missing package, missing build record and unexpected target fail before signing", () => {
  for (const failure of ["package", "record", "unexpected"]) {
    const f = fixture(["darwin-arm64"]);
    if (failure === "package") rmSync(join(f.dir, required(f.packages[0])));
    if (failure === "record") rmSync(join(f.dir, "darwin-arm64-desktop-build.json"));
    if (failure === "unexpected") writeFileSync(join(f.dir, "darwin-x64-Arise_1.2.0_x64.dmg"), "unexpected");
    expect(() => signDesktopArtifacts(f.dir, "v1.2.0", signer)).toThrow("inventory");
    expect(existsSync(join(f.dir, "desktop-release.json.sig"))).toBe(false);
  }
});

test("empty packages and mismatched daemon identities fail closed", () => {
  for (const failure of ["empty", "build", "version"]) {
    const f = fixture(["darwin-arm64"]);
    if (failure === "empty") writeFileSync(join(f.dir, required(f.packages[0])), "");
    if (failure === "build") {
      writeFileSync(join(f.dir, "upgrade-manifest.json"), JSON.stringify(sampleManifest({ version: "1.2.0", tag: "v1.2.0" })));
    }
    if (failure === "version") {
      writeFileSync(
        join(f.dir, "darwin-arm64-desktop-build.json"),
        JSON.stringify({ target: "darwin-arm64", ...JSON.parse(buildInfoJson("2.0.0", "other")) }),
      );
    }
    expect(() => signDesktopArtifacts(f.dir, "v1.2.0", signer)).toThrow();
    expect(existsSync(join(f.dir, "desktop-release.json.sig"))).toBe(false);
  }
});

test("build records reject invalid identity, malformed fields, wrong target and overwriting", () => {
  const f = fixture(["darwin-arm64"]);
  expect(() => writeDesktopBuild(f.dir, "darwin-arm64", f.infoFile)).toThrow();
  expect(() => writeDesktopBuild(f.dir, "windows-x64", f.infoFile)).toThrow("unsupported");
  for (const info of [null, {}, { version: "1.2.0" }, { version: "1.2.0", assetsHash: "hash", buildId: "wrong" }]) {
    writeFileSync(f.infoFile, JSON.stringify(info));
    expect(() => writeDesktopBuild(f.dir, "linux-x64", f.infoFile)).toThrow();
    expect(existsSync(join(f.dir, "linux-x64-desktop-build.json"))).toBe(false);
  }
  writeFileSync(
    join(f.dir, "darwin-arm64-desktop-build.json"),
    JSON.stringify({ target: "linux-x64", ...JSON.parse(buildInfoJson("1.2.0", "fixture-assets")) }),
  );
  expect(() => signDesktopArtifacts(f.dir, "v1.2.0", signer)).toThrow("target");
});

test("CLI-only releases remain unchanged", () => {
  const f = fixture([]);
  expect(() => signDesktopArtifacts(f.dir, "v1.2.0", signer)).not.toThrow();
  expect(existsSync(join(f.dir, "desktop-release.json"))).toBe(false);
});

test("record command validates arguments and writes only the requested target record", () => {
  const f = fixture([]);
  const script = join(import.meta.dir, "desktop-artifacts.ts");
  expect(Bun.spawnSync(["bun", script]).exitCode).toBe(1);
  expect(Bun.spawnSync(["bun", script, f.dir, "linux-x64", f.infoFile]).exitCode).toBe(0);
  expect(JSON.parse(readFileSync(join(f.dir, "linux-x64-desktop-build.json"), "utf8"))).toMatchObject({
    target: "linux-x64",
    version: "1.2.0",
  });
});

test("release workflow records build identity after Debian normalization and before protected signing", async () => {
  const text = await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text();
  expect(text.indexOf('bun scripts/desktop-artifacts.ts release "$TARGET" dist/build-info.json')).toBeGreaterThan(
    text.indexOf("bun scripts/debian-version.ts"),
  );
  expect(text.indexOf('bun scripts/release-signing.ts release "$TAG"')).toBeGreaterThan(text.indexOf("record desktop build identity"));
});
