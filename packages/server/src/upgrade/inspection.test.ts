import { describe, expect, test } from "bun:test";
import { assetNameFor } from "./check.js";
import type { PackFact } from "./compatibility.js";
import { createIdentity } from "./identity.js";
import { type InspectionDeps, InspectionStore, inspect, normalizeTarget } from "./inspection.js";
import { MANIFEST_FILE, SIGNATURE_FILE } from "./metadata.js";
import { ReleaseCatalog, type ReleaseInfo, type ReleaseSource } from "./releases.js";
import { SourceError } from "./source.js";
import { sampleManifest, signedFixture } from "./test-support.js";

const standalone = {
  kind: "standalone-binary",
  applyMechanism: "daemon",
  canApply: true,
  reason: "ok",
  destination: "/u/bin/arise",
  manual: null,
} as const;

interface Options {
  current?: string;
  installation?: InspectionDeps["identity"] extends () => infer I ? (I extends { installation: infer N } ? N : never) : never;
  versions?: string[];
  manifestVersion?: string;
  packs?: PackFact[];
  free?: number | undefined;
  enabled?: boolean;
  keys?: boolean;
  unsigned?: boolean;
  fail?: SourceError;
  manifest?: Parameters<typeof sampleManifest>[0];
}

function fixture(o: Options = {}) {
  const versions = o.versions ?? ["1.1.0"];
  const signed = signedFixture(
    sampleManifest({
      version: o.manifestVersion ?? versions[0] ?? "1.1.0",
      tag: `v${o.manifestVersion ?? versions[0] ?? "1.1.0"}`,
      assets: [{ ...sampleManifest().assets[0]!, name: assetNameFor(versions[0] ?? "1.1.0", "darwin", "arm64") }],
      ...o.manifest,
    }),
  );
  const releases: ReleaseInfo[] = versions.map((version) => ({
    tag: `v${version}`,
    version,
    prerelease: version.includes("-"),
    publishedAt: null,
    notesUrl: `https://notes/${version}`,
    assets: [assetNameFor(version, "darwin", "arm64"), ...(o.unsigned === true ? [] : [MANIFEST_FILE, SIGNATURE_FILE])].map((name) => ({
      name,
      size: 1,
      url: `https://api.github.com/${name}`,
    })),
  }));
  const downloads: string[] = [];
  const source: ReleaseSource = {
    list: () => (o.fail === undefined ? Promise.resolve({ status: "ok", releases, etag: undefined }) : Promise.reject(o.fail)),
    download: (asset) => {
      downloads.push(asset.name);
      return Promise.resolve(asset.name === MANIFEST_FILE ? signed.bytes : new TextEncoder().encode(signed.signature));
    },
  };
  const identity = {
    ...createIdentity("hash", o.installation ?? standalone, "boot"),
    productVersion: o.current ?? "1.0.0",
    schemaIndex: 50,
  };
  const deps: InspectionDeps = {
    identity: () => identity,
    catalog: new ReleaseCatalog(source),
    source,
    keys: o.keys === false ? [] : signed.keys,
    platform: "darwin",
    arch: "arm64",
    packFacts: () => o.packs ?? [],
    activity: () => ({ running: 2, queued: 0, jobs: 1 }),
    fingerprint: () => "fp",
    homeBytes: () => 1000,
    freeBytes: () => ("free" in o ? o.free : 10_000_000),
    enabled: o.enabled ?? true,
    drainMs: 300_000,
  };
  return { deps, downloads };
}

const stable = { target: undefined, channel: "stable", preview: false } as const;

describe("inspect", () => {
  test("a verified, compatible release is applicable and pinned", async () => {
    const { deps } = fixture();
    const { pinned, view } = await inspect(deps, stable);
    expect(view).toMatchObject({
      canApply: true,
      blockers: [],
      noop: false,
      target: { version: "1.1.0", asset: "arise-1.1.0-darwin-arm64.tar.gz" },
      verification: { signed: true, keyId: "test-key" },
      current: { version: "1.0.0", destination: "/u/bin/arise" },
      drain: { active: { running: 2 }, deadlineMs: 300_000 },
    });
    expect(view.rollback).toContain("committed");
    expect(view.backup.scope).toContain("Arise database");
    expect(view.backup.scope).toContain("left in place, not backed up or restored");
    expect(view.backup.scope).not.toContain("Whole home");
    expect(pinned?.asset.name).toBe("arise-1.1.0-darwin-arm64.tar.gz");
  });

  test("the digest changes when the installation fingerprint changes", async () => {
    const a = await inspect(fixture().deps, stable);
    const other = fixture().deps;
    const b = await inspect({ ...other, fingerprint: () => "fp2" }, stable);
    expect(a.view.digest).not.toBe(b.view.digest);
  });

  test("unsupported installations are blocked but still described", async () => {
    const guide = { title: "t", steps: ["s"], doc: "d" };
    const { view, pinned } = await inspect(
      fixture({
        installation: {
          kind: "source",
          applyMechanism: "manual",
          canApply: false,
          reason: "source-checkout",
          destination: null,
          manual: guide,
        },
      }).deps,
      stable,
    );
    expect(view.canApply).toBe(false);
    expect(view.blockers.map((b) => b.code)).toContain("unsupported-installation");
    expect(view.target?.version).toBe("1.1.0");
    expect(pinned).toBeDefined();
  });

  test("policy and same-version targets are refused and implicit selection never downgrades", async () => {
    expect((await inspect(fixture({ enabled: false }).deps, stable)).view.blockers.map((b) => b.code)).toContain("upgrade-disabled");
    const down = await inspect(fixture({ current: "2.0.0" }).deps, stable);
    expect(down.view).toMatchObject({ canApply: false, target: null, blockers: [{ code: "no-newer-release" }] });
    const same = await inspect(fixture({ current: "1.1.0" }).deps, stable);
    expect(same.view).toMatchObject({ noop: true, canApply: false });
    expect(same.view.blockers.map((b) => b.code)).toContain("already-current");
  });

  test("an exact compatible signed older target is pinned but a schema-incompatible older target is blocked", async () => {
    const request = { ...stable, target: "1.1.0" };
    const compatible = await inspect(fixture({ current: "2.0.0" }).deps, request);
    expect(compatible.view).toMatchObject({ canApply: true, verification: { signed: true }, warnings: [{ code: "downgrade" }] });
    expect(compatible.pinned?.release.version).toBe("1.1.0");
    const incompatible = await inspect(fixture({ current: "2.0.0", manifest: { schemaIndex: 49 } }).deps, request);
    expect(incompatible.view).toMatchObject({ canApply: false, verification: { signed: true }, blockers: [{ code: "schema-newer" }] });
  });

  test("desktop apply capability cannot authorize a standalone review token", async () => {
    for (const mechanism of [false, true]) {
      const { deps } = fixture({
        installation: {
          ...standalone,
          kind: mechanism ? "standalone-binary" : "desktop-sidecar",
          applyMechanism: mechanism ? "desktop" : "daemon",
          canApply: true,
        },
      });
      const { view } = await inspect(deps, stable);
      expect(view.canApply).toBe(false);
      expect(view.blockers.map((item) => item.code)).toContain("desktop-owned");
      expect(view.token).toBeNull();
    }
  });

  test("targets must be exact published versions on the right channel", async () => {
    const f = fixture({ versions: ["1.2.0-rc.1", "1.1.0"], manifestVersion: "1.2.0-rc.1", manifest: { channel: "prerelease" } });
    expect((await inspect(f.deps, { ...stable, target: "v1.2.0-rc.1" })).view.blockers[0]?.code).toBe("channel-mismatch");
    expect((await inspect(f.deps, { ...stable, target: "^1.0.0" })).view.blockers[0]?.code).toBe("invalid-target");
    expect((await inspect(f.deps, { ...stable, target: "9.9.9" })).view.blockers[0]?.code).toBe("unknown-target");
    const rc = await inspect(f.deps, { target: "1.2.0-rc.1", channel: "prerelease", preview: false });
    expect(rc.view).toMatchObject({ canApply: true, target: { version: "1.2.0-rc.1" } });
  });

  test("no release in the channel and catalog failures are blockers", async () => {
    expect((await inspect(fixture({ versions: [] }).deps, stable)).view.blockers[0]?.code).toBe("no-release");
    expect((await inspect(fixture({ fail: new SourceError("offline", "down") }).deps, stable)).view.blockers[0]?.code).toBe(
      "release-offline",
    );
  });

  test("releases without a trusted signed manifest cannot be applied and nothing is downloaded unverified", async () => {
    const unsigned = fixture({ unsigned: true });
    const r = await inspect(unsigned.deps, stable);
    expect(r.view.blockers.map((b) => b.code)).toContain("unsigned-release");
    expect(r.view.verification.signed).toBe(false);
    expect(r.pinned).toBeUndefined();
    expect(unsigned.downloads).toEqual([]);
    expect((await inspect(fixture({ keys: false }).deps, stable)).view.blockers.map((b) => b.code)).toContain("no-trusted-keys");
  });

  test("a manifest signed for another version is rejected", async () => {
    const r = await inspect(fixture({ versions: ["1.1.0"], manifestVersion: "1.3.0" }).deps, stable);
    expect(r.view.blockers.map((b) => b.code)).toContain("manifest-identity-mismatch");
  });

  test("config and schema support gate the upgrade", async () => {
    const config = await inspect(fixture({ manifest: { configVersion: 2 } }).deps, stable);
    expect(config.view.blockers.map((b) => b.code)).toContain("config-unsupported");
    const schema = await inspect(fixture({ manifest: { schemaIndex: 10 } }).deps, stable);
    expect(schema.view.blockers.map((b) => b.code)).toContain("schema-newer");
  });

  test("active incompatible packs block and disabled ones warn", async () => {
    const pack = (id: string, enabled: boolean): PackFact => ({
      scope: "user",
      id,
      version: "1.0.0",
      tier: "user",
      enabled,
      invalid: false,
      arise: "^2.0.0",
    });
    const r = await inspect(fixture({ packs: [pack("a/on", true), pack("b/off", false)] }).deps, stable);
    expect(r.view.packs).toEqual({ blockers: 1, warnings: 1 });
    expect(r.view.canApply).toBe(false);
    expect(r.view.warnings.map((w) => w.code)).toContain("pack-incompatible");
  });

  test("insufficient or unknown disk space blocks", async () => {
    expect((await inspect(fixture({ free: 100 }).deps, stable)).view.blockers.map((b) => b.code)).toContain("insufficient-space");
    expect((await inspect(fixture({ free: undefined }).deps, stable)).view.blockers.map((b) => b.code)).toContain("free-space-unknown");
  });
});

describe("InspectionStore", () => {
  async function pinned() {
    const r = await inspect(fixture().deps, stable);
    if (r.pinned === undefined) throw new Error("fixture");
    return r.pinned;
  }

  test("tokens are single use and expire", async () => {
    let now = 0;
    const store = new InspectionStore(100, 4, () => now);
    const view = store.put(await pinned());
    expect(view.token).toMatch(/^[0-9a-f]{48}$/);
    expect(view.expiresAt).toBe(100);
    expect(store.take(view.token ?? "")).toBeDefined();
    expect(store.take(view.token ?? "")).toBeUndefined();
    const again = store.put(await pinned());
    now = 200;
    expect(store.take(again.token ?? "")).toBeUndefined();
    expect(store.take("nope")).toBeUndefined();
  });

  test("keeps a bounded number of pending inspections", async () => {
    const store = new InspectionStore(1000, 2, () => 0);
    const first = store.put(await pinned());
    store.put(await pinned());
    store.put(await pinned());
    expect(store.take(first.token ?? "")).toBeUndefined();
  });
});

test("normalizeTarget accepts one v prefix and exact versions only", () => {
  expect(normalizeTarget("v1.2.3")).toBe("1.2.3");
  expect(normalizeTarget("1.2.3-rc.1")).toBe("1.2.3-rc.1");
  expect(normalizeTarget("vv1.2.3")).toBeUndefined();
  expect(normalizeTarget("1.2")).toBeUndefined();
  expect(normalizeTarget(">=1.0.0")).toBeUndefined();
});
