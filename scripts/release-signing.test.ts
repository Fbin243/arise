import { expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MANIFEST_FILE, SIGNATURE_FILE, verifyManifest } from "../packages/server/src/upgrade/metadata.ts";
import { generateSigningKey, publicKeyOf } from "../packages/server/src/upgrade/signing.ts";
import { TRUSTED_RELEASE_KEYS } from "../packages/server/src/upgrade/trust.ts";
import { writeDesktopBuild } from "./desktop-artifacts.ts";
import { expectedAssets } from "./release-config.ts";
import { extractSection } from "./release-notes.ts";
import { signRelease, validateReleaseSigner } from "./release-signing.ts";
import { releaseSigningEnv } from "./release-signing-env.ts";
import { buildInfoJson } from "./upgrade-manifest.ts";

const key = generateSigningKey("fixture-only");
const env = { privateKey: key.privateKeyPem, keyId: key.trusted.keyId, publicKey: key.trusted.publicKey };

test("environment reader accepts explicit fixture-only inputs without reading inherited credentials", () => {
  expect(releaseSigningEnv({})).toEqual({ privateKey: undefined, keyId: undefined, publicKey: undefined, repository: undefined });
  expect(
    releaseSigningEnv({
      ARISE_RELEASE_SIGNING_KEY: env.privateKey,
      ARISE_RELEASE_KEY_ID: env.keyId,
      ARISE_RELEASE_PUBLIC_KEY: env.publicKey,
      OTHER_VALUE: "ignored",
    }),
  ).toEqual({ ...env, repository: undefined });
});

test("signing requires independently pinned, unique, active public metadata", () => {
  expect(validateReleaseSigner(env, [key.trusted])).toEqual({ privateKey: key.privateKeyPem, keyId: "fixture-only" });
  for (const field of ["privateKey", "keyId", "publicKey"]) {
    expect(() => validateReleaseSigner({ ...env, [field]: undefined }, [key.trusted])).toThrow("requires");
  }
  for (const trusted of [[], [{ ...key.trusted, revoked: true }], [key.trusted, key.trusted], [{ ...key.trusted, keyId: "other" }]]) {
    expect(() => validateReleaseSigner(env, trusted)).toThrow("active compiled trust pin");
  }
  expect(() => validateReleaseSigner({ ...env, keyId: "bad\nvalue" }, [key.trusted])).toThrow("key id");
  expect(() => validateReleaseSigner({ ...env, publicKey: "other" }, [key.trusted])).toThrow("active compiled trust pin");
});

test("wrong and malformed private secrets fail with a fixed diagnostic", () => {
  for (const privateKey of [generateSigningKey("other").privateKeyPem, "fixture-secret-not-a-key"]) {
    expect(() => validateReleaseSigner({ ...env, privateKey }, [key.trusted])).toThrow(
      "release signing private key does not match the pinned public key",
    );
  }
  expect(() => validateReleaseSigner(env, TRUSTED_RELEASE_KEYS)).toThrow("active compiled trust pin");
  for (const pin of TRUSTED_RELEASE_KEYS) {
    expect(() => validateReleaseSigner({ ...env, keyId: pin.keyId, publicKey: pin.publicKey }, TRUSTED_RELEASE_KEYS)).toThrow(
      "release signing private key does not match the pinned public key",
    );
  }
});

test("a matching public pin cannot authorize a non-Ed25519 signing algorithm", () => {
  const privateKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const pin = publicKeyOf(privateKey, "wrong-algorithm");
  expect(() => validateReleaseSigner({ privateKey, keyId: pin.keyId, publicKey: pin.publicKey }, [pin])).toThrow(
    "release signing private key does not match the pinned public key",
  );
});

test("the actual command fails closed without configuration or pins and does not reveal secrets", () => {
  for (const values of [{}, { ARISE_RELEASE_SIGNING_KEY: "fixture-secret-not-a-key", ARISE_RELEASE_KEY_ID: "fixture-only" }]) {
    const child = Bun.spawnSync([process.execPath, join(import.meta.dir, "release-signing.ts")], {
      env: { PATH: "/usr/bin:/bin", ...values },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(child.exitCode).toBe(1);
    expect(child.stdout.toString()).toBe("");
    expect(child.stderr.toString()).toContain("release signing failed");
    expect(child.stderr.toString()).not.toContain("fixture-secret-not-a-key");
  }
});

test("signs actual packaged fixture bytes only after pin validation and refuses stale output", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-signing-"));
  try {
    expect(() => signRelease(root, "v1.2.0", env, [key.trusted])).toThrow("requires CLI archives");
    const stem = "arise-1.2.0-darwin-arm64";
    const contents = join(root, "package", stem);
    mkdirSync(contents, { recursive: true });
    writeFileSync(join(contents, "arise"), "fixture binary");
    writeFileSync(join(contents, "build-info.json"), buildInfoJson("1.2.0", "fixture-assets"));
    expect(Bun.spawnSync(["tar", "-czf", join(root, `${stem}.tar.gz`), "-C", join(root, "package"), stem]).exitCode).toBe(0);
    expect(() => signRelease(root, "v1.2.0", env, [])).toThrow("compiled trust pin");
    expect(existsSync(join(root, MANIFEST_FILE))).toBe(false);
    signRelease(root, "v1.2.0", env, [key.trusted]);
    const bytes = readFileSync(join(root, MANIFEST_FILE));
    const signature = readFileSync(join(root, SIGNATURE_FILE), "utf8");
    expect(verifyManifest(bytes, signature, [key.trusted], { version: "1.2.0" }).ok).toBe(true);
    expect(() => signRelease(root, "v1.2.0", env, [key.trusted])).toThrow("preexisting");
    expect(readFileSync(join(root, MANIFEST_FILE))).toEqual(bytes);
    expect(readFileSync(join(root, SIGNATURE_FILE), "utf8")).toBe(signature);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("release workflow keeps environment-scoped signing and independently pinned public metadata", async () => {
  const workflow = await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text();
  expect(workflow).toContain("environment: release-signing");
  expect(workflow).toMatch(/ARISE_RELEASE_PUBLIC_KEY: \$\{\{ vars\.ARISE_RELEASE_PUBLIC_KEY \}\}/);
  expect(workflow).toContain('run: bun scripts/release-signing.ts release "$TAG"');
  expect(workflow).not.toContain("run: bun scripts/upgrade-manifest.ts release");
});

test("protected signing includes authoritative changelog notes and a single UTC publication date in updater metadata", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-signing-publication-"));
  try {
    const stem = "arise-1.2.0-darwin-arm64";
    const contents = join(root, "package", stem);
    mkdirSync(contents, { recursive: true });
    writeFileSync(join(contents, "arise"), "fixture binary");
    writeFileSync(join(contents, "build-info.json"), buildInfoJson("1.2.0", "fixture-assets"));
    expect(Bun.spawnSync(["tar", "-czf", join(root, `${stem}.tar.gz`), "-C", join(root, "package"), stem]).exitCode).toBe(0);
    writeDesktopBuild(root, "darwin-arm64", join(contents, "build-info.json"));
    for (const name of expectedAssets("1.2.0", [], ["darwin-arm64"]).filter((asset) => !asset.endsWith(".json"))) {
      writeFileSync(join(root, name), `fixture:${name}`);
    }
    const before = Date.now();
    signRelease(root, "v1.2.0", { ...env, repository: "fixture/releases" }, [key.trusted]);
    const manifest: { notes: string; pub_date: string } = JSON.parse(readFileSync(join(root, "latest.json"), "utf8"));
    const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
    expect(manifest.notes).toBe(extractSection(changelog, "1.2.0"));
    expect(new Date(manifest.pub_date).toISOString()).toBe(manifest.pub_date);
    expect(Date.parse(manifest.pub_date)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(manifest.pub_date)).toBeLessThanOrEqual(Date.now());
    expect(existsSync(join(root, "latest.json.sig.json"))).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("signing runbook records tag-only approval risk and separates provisioning from signed execution", async () => {
  const runbook = await Bun.file(new URL("../docs/release-signing.md", import.meta.url)).text();
  expect(runbook).toContain("no required reviewers");
  expect(runbook).toContain("signing can run automatically on eligible tags without human Environment approval");
  expect(runbook).toContain("A branch dry run cannot enter the tag-only Environment");
  expect(runbook).toContain("gh workflow run release.yml --ref v1.1.0 -f dry_run=true -f tag=v1.1.0");
  expect(runbook).toContain("Creating/pushing a matching tag also triggers the publishing workflow");
  expect(runbook).toContain("The signing-configuration blocker is removed");
  expect(runbook).toContain("2026-12-01T06:09:55Z");
  expect(runbook).toContain("No actual signing, signed dry run, tag, installation or publication has been performed");
  expect(runbook).not.toContain("Signing and publication are blocked until the operator upgrades the plan");
});
