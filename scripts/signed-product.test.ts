import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createIdentity } from "../packages/server/src/upgrade/identity.ts";
import { type InspectionDeps, inspect } from "../packages/server/src/upgrade/inspection.ts";
import { MANIFEST_FILE, type Manifest, SIGNATURE_FILE } from "../packages/server/src/upgrade/metadata.ts";
import { ReleaseCatalog, type ReleaseInfo, type ReleaseSource } from "../packages/server/src/upgrade/releases.ts";
import { runSmoke, stageCandidate } from "../packages/server/src/upgrade/stage.ts";
import { signedFixture } from "../packages/server/src/upgrade/test-support.ts";
import { TRUSTED_RELEASE_KEYS } from "../packages/server/src/upgrade/trust.ts";
import { buildSignedProductFixture } from "./signed-product-fixture.ts";
import { startRunningProduct } from "./running-product-fixture.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-signed-product-")));
let product: Awaited<ReturnType<typeof buildSignedProductFixture>>;

beforeAll(async () => {
  product = await buildSignedProductFixture(root);
}, 180_000);

afterAll(() => rmSync(root, { recursive: true, force: true }));

function fixture(manifest: Manifest = product.manifest) {
  const signed = signedFixture(manifest);
  const release: ReleaseInfo = {
    tag: manifest.tag,
    version: manifest.version,
    prerelease: false,
    publishedAt: null,
    notesUrl: "https://example.invalid/fixture",
    assets: [MANIFEST_FILE, SIGNATURE_FILE, product.asset.name].map((name) => ({
      name,
      size: name === product.asset.name ? product.asset.size : 1,
      url: `https://example.invalid/${name}`,
    })),
  };
  const requests: string[] = [];
  const source: ReleaseSource = {
    list: () => Promise.resolve({ status: "ok", releases: [release], etag: undefined }),
    download: (asset) => {
      requests.push(asset.name);
      if (asset.name === MANIFEST_FILE) return Promise.resolve(signed.bytes);
      if (asset.name === SIGNATURE_FILE) return Promise.resolve(new TextEncoder().encode(signed.signature));
      if (asset.name === product.asset.name) return Promise.resolve(new Uint8Array(readFileSync(product.archive)));
      return Promise.reject(new Error("unexpected fixture download"));
    },
  };
  const installation = { kind: "standalone-binary", canApply: true, reason: "fixture", destination: product.dest, manual: null } as const;
  const identity = { ...createIdentity("old-assets", installation, "old-boot"), productVersion: "0.0.1", schemaIndex: 0 };
  const deps: InspectionDeps = {
    identity: () => identity,
    catalog: new ReleaseCatalog(source),
    source,
    keys: signed.keys,
    platform: process.platform,
    arch: process.arch,
    packFacts: () => [],
    activity: () => ({ running: 0, queued: 0, jobs: 0 }),
    fingerprint: () => "isolated-product-fixture",
    homeBytes: () => 0,
    freeBytes: () => 10_000_000_000,
    enabled: true,
    drainMs: 1000,
  };
  return { deps, requests, release };
}

const request = { target: undefined, channel: "stable", preview: false } as const;
const digest = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

test("actual compiled daemon serves authenticated identity and embedded dashboard in an isolated no-provider home", async () => {
  const daemon = await startRunningProduct(product.binary, root);
  try {
    const health = await fetch(`${daemon.url}/api/health`);
    expect(await health.json()).toEqual({ ok: true });
    expect((await fetch(`${daemon.url}/api/version`)).status).toBe(401);
    const response = await fetch(`${daemon.url}/api/version`, { headers: { authorization: `Bearer ${daemon.token}` } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      productVersion: product.version,
      buildId: product.asset.buildId,
      assetsHash: product.asset.assetsHash,
      schemaIndex: product.manifest.schemaIndex,
      installation: { canApply: false },
    });
    const dashboard = await fetch(`${daemon.url}/`);
    expect(dashboard.status).toBe(200);
    expect(await dashboard.text()).toContain('<div id="root">');
    expect(existsSync(join(daemon.home, "arise.db"))).toBe(true);
    expect(readFileSync(join(root, "fixture-runtime-probed"), "utf8")).toBe("2.3.2");
    expect(existsSync(join(daemon.home, "state", "upgrades"))).toBe(false);
    expect(TRUSTED_RELEASE_KEYS.map((key) => key.keyId)).not.toContain("test-key");
  } finally {
    expect(await daemon.stop()).toBe(0);
  }
}, 30_000);

test("ephemeral signed release metadata stages and smokes the real compiled product with embedded assets", async () => {
  const f = fixture();
  const result = await inspect(f.deps, request);
  expect(result.view).toMatchObject({ canApply: true, blockers: [], verification: { signed: true, keyId: "test-key" } });
  const pinned = result.pinned;
  if (pinned === undefined) throw new Error("signed product was not pinned");
  const before = digest(product.dest);
  const staged = await stageCandidate({
    source: f.deps.source,
    assets: pinned.release.assets,
    asset: pinned.asset,
    version: pinned.manifest.version,
    dest: product.dest,
    id: "signed-product",
    smoke: runSmoke,
  });
  expect(digest(staged.candidate)).toBe(product.asset.binarySha256);
  expect(digest(product.dest)).toBe(before);
  expect(f.requests).toEqual([MANIFEST_FILE, SIGNATURE_FILE, product.asset.name]);
  expect(await runSmoke(staged.candidate, product.version)).toBe(true);
}, 60_000);

test("legacy empty trust pins reject the signed product before archive download or staging", async () => {
  const f = fixture();
  const result = await inspect({ ...f.deps, keys: [] }, request);
  expect(result.view.canApply).toBe(false);
  expect(result.view.blockers.map((issue) => issue.code)).toContain("no-trusted-keys");
  expect(f.requests).toEqual([]);
  expect(existsSync(join(root, "installation", ".arise-upgrade-production"))).toBe(false);
});

test("production trust rejects an ephemeral signed product before archive download or staging", async () => {
  const f = fixture();
  const result = await inspect({ ...f.deps, keys: TRUSTED_RELEASE_KEYS }, request);
  expect(result.view.canApply).toBe(false);
  expect(result.view.blockers.map((issue) => issue.code)).toContain("manifest-unknown-key");
  expect(f.requests).toEqual([MANIFEST_FILE, SIGNATURE_FILE]);
  expect(existsSync(join(root, "installation", ".arise-upgrade-production"))).toBe(false);
});

test("a different ephemeral signer cannot authenticate the product archive", async () => {
  const f = fixture();
  const other = signedFixture(product.manifest);
  const result = await inspect({ ...f.deps, keys: other.keys }, request);
  expect(result.view.canApply).toBe(false);
  expect(result.view.blockers.map((issue) => issue.code)).toContain("manifest-bad-signature");
  expect(f.requests).toEqual([MANIFEST_FILE, SIGNATURE_FILE]);
});

test("even correctly signed metadata cannot stage a product binary with a mismatching digest", async () => {
  const f = fixture({ ...product.manifest, assets: [{ ...product.asset, binarySha256: "0".repeat(64) }] });
  const result = await inspect(f.deps, request);
  expect(result.view.canApply).toBe(true);
  const pinned = result.pinned;
  if (pinned === undefined) throw new Error("signed product was not pinned");
  const before = digest(product.dest);
  await expect(
    stageCandidate({
      source: f.deps.source,
      assets: pinned.release.assets,
      asset: pinned.asset,
      version: pinned.manifest.version,
      dest: product.dest,
      id: "wrong-binary",
      smoke: () => Promise.reject(new Error("unverified binary executed")),
    }),
  ).rejects.toMatchObject({ code: "binary-mismatch" });
  expect(digest(product.dest)).toBe(before);
  expect(existsSync(join(root, "installation", ".arise-upgrade-wrong-binary"))).toBe(false);
}, 60_000);
