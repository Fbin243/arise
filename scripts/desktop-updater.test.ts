import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateSigningKey } from "../packages/server/src/upgrade/signing.ts";
import { TRUSTED_RELEASE_KEYS } from "../packages/server/src/upgrade/trust.ts";
import { desktopUpdaterEndpoint, desktopUpdaterFiles, writeDesktopUpdater } from "./desktop-updater.ts";
import { tauriPublicKey, verifyTauriArtifact } from "./tauri-signing.ts";

const dirs: string[] = [];
const key = generateSigningKey("updater-fixture");
const publication = { notes: "### Fixed\n\nKeep all quest state.", publishedAt: "2026-12-02T08:09:10.123Z" };
const signer = { privateKey: key.privateKeyPem, keyId: key.trusted.keyId, repository: "fixture/releases", publication };
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "arise-updater-"));
  dirs.push(dir);
  const artifacts = [
    ["darwin-arm64", "app.tar.gz"],
    ["darwin-arm64", "dmg"],
    ["linux-x64", "AppImage"],
    ["linux-x64", "deb"],
    ["linux-arm64", "AppImage"],
    ["linux-arm64", "deb"],
  ].map(([target = "", extension = ""]) => {
    const name = `${target}-Arise_1.2.0.${extension}`;
    const bytes = Buffer.from(`package:${name}`);
    writeFileSync(join(dir, name), bytes);
    return {
      target,
      name,
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      buildId: "build",
      assetsHash: "assets",
    };
  });
  return { dir, artifacts };
}

test("publishes immutable package URLs, standard signatures and explicit format-specific targets", () => {
  const f = fixture();
  const files = desktopUpdaterFiles(f.dir, "v1.2.0", f.artifacts, signer);
  writeDesktopUpdater(f.dir, files);
  const manifest: {
    version: string;
    channel: string;
    channelEndpoint: string;
    platforms: Record<string, { url: string; signature: string; buildId: string; assetsHash: string }>;
  } = JSON.parse(readFileSync(join(f.dir, "latest.json"), "utf8"));
  expect(manifest.version).toBe("1.2.0");
  expect(manifest).toMatchObject({ notes: publication.notes, pub_date: publication.publishedAt });
  expect(manifest.channel).toBe("stable");
  expect(manifest.channelEndpoint).toBe("https://github.com/fixture/releases/releases/latest/download/latest.json");
  expect(Object.keys(manifest.platforms)).toEqual([
    "darwin-aarch64",
    "linux-x86_64-appimage",
    "linux-x86_64-deb",
    "linux-aarch64-appimage",
    "linux-aarch64-deb",
  ]);
  for (const entry of Object.values(manifest.platforms)) {
    expect(entry).toMatchObject({ buildId: "build", assetsHash: "assets" });
    expect(entry.url.startsWith("https://github.com/fixture/releases/releases/download/v1.2.0/")).toBe(true);
    const name = new URL(entry.url).pathname.split("/").at(-1) ?? "";
    expect(readFileSync(join(f.dir, `${name}.sig`), "utf8")).toBe(entry.signature);
    expect(verifyTauriArtifact(readFileSync(join(f.dir, name)), entry.signature, tauriPublicKey(key.trusted.publicKey))).toBe(true);
    expect(verifyTauriArtifact(Buffer.from("wrong bytes"), entry.signature, tauriPublicKey(key.trusted.publicKey))).toBe(false);
  }
  expect(files.has("latest.json.sig.json")).toBe(true);
  expect(JSON.stringify([...files])).not.toContain(key.privateKeyPem);
  expect(() => writeDesktopUpdater(f.dir, files)).toThrow();
});

test("stable discovery excludes prereleases and prerelease discovery requires an explicit matching tag", () => {
  expect(desktopUpdaterEndpoint("fixture/releases", "stable")).toEndWith("/latest/download/latest.json");
  expect(desktopUpdaterEndpoint("fixture/releases", "prerelease", "v1.2.0-rc.1")).toEndWith("/download/v1.2.0-rc.1/latest.json");
  expect(desktopUpdaterEndpoint("fixture/releases", "stable", "v1.2.0")).toEndWith("/download/v1.2.0/latest.json");
  for (const channel of ["stable", "prerelease"] as const) {
    const wrong = channel === "stable" ? "v1.2.0-rc.1" : "v1.2.0";
    expect(() => desktopUpdaterEndpoint("fixture/releases", channel, wrong)).toThrow("channel");
  }
  expect(() => desktopUpdaterEndpoint("fixture/releases", "prerelease")).toThrow();
  const f = fixture();
  const files = desktopUpdaterFiles(f.dir, "v1.2.0-rc.1", f.artifacts, signer);
  expect(JSON.parse(files.get("latest.json") ?? "{}")).toMatchObject({
    channel: "prerelease",
    channelEndpoint: "https://github.com/fixture/releases/releases/download/v1.2.0-rc.1/latest.json",
    notes: publication.notes,
    pub_date: publication.publishedAt,
  });
});

test("publication refuses missing or unsafe repository, duplicate targets, changed bytes and stale output", () => {
  const f = fixture();
  expect(() => desktopUpdaterFiles(f.dir, "v1.2.0", f.artifacts, { ...signer, repository: undefined })).toThrow("repository");
  for (const repository of ["../owner/repo", "owner/repo?token=secret", "https://github.com/owner/repo"]) {
    expect(() => desktopUpdaterFiles(f.dir, "v1.2.0", f.artifacts, { ...signer, repository })).toThrow("repository");
  }
  expect(() => desktopUpdaterFiles(f.dir, "v1.2.0", [...f.artifacts, ...f.artifacts], signer)).toThrow("duplicate");
  for (const artifact of f.artifacts) {
    if (artifact.name.endsWith(".dmg")) continue;
    expect(() => desktopUpdaterFiles(f.dir, "v1.2.0", [{ ...artifact, sha256: "wrong" }], signer)).toThrow("changed");
    expect(() => desktopUpdaterFiles(f.dir, "v1.2.0", [{ ...artifact, size: 0 }], signer)).toThrow("changed");
    writeFileSync(join(f.dir, `${artifact.name}.sig`), "stale");
    expect(() => desktopUpdaterFiles(f.dir, "v1.2.0", f.artifacts, signer)).toThrow("preexisting");
    rmSync(join(f.dir, `${artifact.name}.sig`));
  }
  writeFileSync(join(f.dir, "latest.json"), "stale");
  expect(() => desktopUpdaterFiles(f.dir, "v1.2.0", f.artifacts, signer)).toThrow("preexisting");
  expect(existsSync(join(f.dir, "desktop-updater.pub"))).toBe(false);
});

test("rejects unsupported target, path traversal, wrong package format and empty updater inventories", () => {
  const f = fixture();
  const artifact = f.artifacts[0];
  if (artifact === undefined) throw new Error("missing fixture");
  for (const overrides of [{ target: "darwin-x64" }, { name: "../package.app.tar.gz" }, { name: "package.deb" }]) {
    expect(() => desktopUpdaterFiles(f.dir, "v1.2.0", [{ ...artifact, ...overrides }], signer)).toThrow();
  }
  expect(() => desktopUpdaterFiles(f.dir, "v1.2.0", [], signer)).toThrow("no updater artifacts");
});

test("missing notes and invalid publication dates fail before writing any updater output", () => {
  const f = fixture();
  for (const value of [undefined, { ...publication, notes: "" }, { ...publication, publishedAt: "not-a-date" }]) {
    expect(() => desktopUpdaterFiles(f.dir, "v1.2.0", f.artifacts, { ...signer, publication: value })).toThrow("publication requires");
    expect(existsSync(join(f.dir, "latest.json"))).toBe(false);
    expect(existsSync(join(f.dir, "desktop-updater.pub"))).toBe(false);
  }
});

test("native configuration pins the protected release key without granting dashboard updater permissions", async () => {
  const config = await Bun.file(new URL("../packages/desktop/src-tauri/tauri.conf.json", import.meta.url)).json();
  const trusted = TRUSTED_RELEASE_KEYS[0];
  if (trusted === undefined) throw new Error("missing release pin");
  expect(config.bundle.createUpdaterArtifacts).toBe(true);
  expect(config.plugins.updater.pubkey).toBe(tauriPublicKey(trusted.publicKey));
  expect(config.plugins.updater.endpoints).toEqual([desktopUpdaterEndpoint("Fbin243/arise", "stable")]);
  const capabilities = await Bun.file(new URL("../packages/desktop/src-tauri/capabilities/local-page.json", import.meta.url)).text();
  expect(capabilities).not.toContain("updater:");
  const main = await Bun.file(new URL("../packages/desktop/src-tauri/src/main.rs", import.meta.url)).text();
  expect(main).toContain("tauri_plugin_updater::Builder::new().build()");
  const workflow = await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text();
  expect(workflow).toContain("--no-sign -- --locked");
  expect(workflow).toContain("bun scripts/desktop-macos.ts");
  expect(workflow).toContain(`-name "Arise_\${VERSION}_aarch64.app.tar.gz"`);
  expect(workflow).not.toContain("-name '*.app.tar.gz'");
});
