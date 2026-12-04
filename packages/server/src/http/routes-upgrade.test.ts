import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActivityHub } from "../infra/activity.js";
import { ChangeBroadcaster } from "../infra/cdc.js";
import { setup } from "../app/test-support.js";
import { createIdentity } from "../upgrade/identity.js";
import type { Installation } from "../upgrade/installation.js";
import { MANIFEST_FILE, SIGNATURE_FILE } from "../upgrade/metadata.js";
import type { ReleaseInfo, ReleaseSource } from "../upgrade/releases.js";
import { UpgradeService } from "../upgrade/service.js";
import { SourceError } from "../upgrade/source.js";
import { sampleManifest, signedFixture } from "../upgrade/test-support.js";
import { createApp } from "./app.js";
import { ApiAuth } from "./auth.js";

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

const source: Installation = {
  kind: "source",
  applyMechanism: "manual",
  canApply: false,
  reason: "source-checkout",
  destination: null,
  manual: { title: "t", steps: ["git pull"], doc: "d" },
};
const standalone: Installation = {
  kind: "standalone-binary",
  applyMechanism: "daemon",
  canApply: true,
  reason: "ok",
  destination: "/u/arise",
  manual: null,
};

function appWith(installation: Installation, offline = false, home?: string) {
  const ctx = setup();
  const dir = home ?? mkdtempSync(join(tmpdir(), "arise-upgrade-route-"));
  if (home === undefined) closers.push(() => rmSync(dir, { recursive: true, force: true }));
  closers.push(() => ctx.engine.close());
  const signed = signedFixture(sampleManifest({ assets: [{ ...sampleManifest().assets[0]!, name: "arise-1.1.0-darwin-arm64.tar.gz" }] }));
  const calls = { list: 0, download: 0 };
  const names = ["arise-1.1.0-darwin-arm64.tar.gz", MANIFEST_FILE, SIGNATURE_FILE];
  const catalog = {
    offline,
    releases: [
      {
        tag: "v1.1.0",
        version: "1.1.0",
        prerelease: false,
        publishedAt: null,
        notesUrl: "https://n",
        assets: names.map((name) => ({ name, size: 1, url: `https://api.github.com/${name}` })),
      },
    ] as ReleaseInfo[],
  };
  const releaseSource: ReleaseSource = {
    list: () => {
      calls.list += 1;
      if (catalog.offline) return Promise.reject(new SourceError("offline", "down"));
      return Promise.resolve({
        status: "ok",
        etag: undefined,
        releases: catalog.releases,
      });
    },
    download: (asset) => {
      calls.download += 1;
      return Promise.resolve(asset.name === MANIFEST_FILE ? signed.bytes : new TextEncoder().encode(signed.signature));
    },
  };
  const identity = { ...createIdentity("hash", installation, "boot"), productVersion: "1.0.0" };
  const upgrade = new UpgradeService({
    engine: ctx.engine,
    home: dir,
    identity: () => identity,
    enabled: true,
    drainMs: 1000,
    activity: () => ({ running: 0, queued: 0, jobs: 0 }),
    source: releaseSource,
    keys: signed.keys,
    platform: "darwin",
    arch: "arm64",
  });
  const app = createApp({
    auth: new ApiAuth("tok"),
    engine: ctx.engine,
    accounts: {
      models: () => Promise.resolve([]),
      providers: () => Promise.resolve([]),
      connectKey: () => Promise.resolve(),
      startOauth: () => Promise.reject(new Error("unused")),
      oauthStatus: () => Promise.reject(new Error("unused")),
      completeOauth: () => Promise.resolve(),
    },
    cdc: new ChangeBroadcaster(ctx.engine.store),
    activity: new ActivityHub(),
    allowedOrigins: [],
    stopFile: join(dir, "STOP"),
    identity: () => identity,
    upgrade,
  });
  const headers = { authorization: "Bearer tok", "content-type": "application/json" };
  return { app, headers, calls, upgrade, catalog, dir, identity };
}

it("rejects a stale default target after the daemon advances, but permits explicit inspection", async () => {
  const { app, headers, calls, identity } = appWith(standalone);
  const listed = await app.request("/api/upgrade/versions", { headers });
  expect(await listed.json()).toMatchObject({ versions: [{ version: "1.1.0", relation: "newer" }] });
  const inspect = async (payload: object) =>
    (await app.request("/api/upgrade/inspect", { method: "POST", headers, body: JSON.stringify(payload) })).json();
  expect(await inspect({ target: "1.1.0", newerOnly: true })).toMatchObject({ canApply: true });
  const downloads = calls.download;
  identity.productVersion = "1.2.0";
  expect(await inspect({ target: "1.1.0", newerOnly: true })).toMatchObject({
    canApply: false,
    token: null,
    blockers: [{ code: "no-newer-release" }],
  });
  expect(calls.download).toBe(downloads);
  expect(await inspect({ target: "1.1.0" })).toMatchObject({ canApply: true, warnings: [{ code: "downgrade" }] });
});

const preferencesPath = "/api/upgrade/preferences";

it("does not report an operation missing when the coordinator is unavailable", async () => {
  const { app, headers } = appWith(standalone);
  const response = await app.request("/api/upgrade/operations/saved-operation", { headers });
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ code: "upgrade-unavailable" });
});

describe("dashboard upgrade endpoints", () => {
  it("authenticates read and write routes and validates the channel, refresh and boolean", async () => {
    const { app, headers } = appWith(standalone);
    for (const path of [preferencesPath, "/api/upgrade/versions"]) {
      expect((await app.request(path)).status).toBe(401);
    }
    expect((await app.request(preferencesPath, { method: "PUT" })).status).toBe(401);
    for (const body of [{ automaticChecks: "true" }, {}, { automaticChecks: false, install: true }]) {
      expect((await app.request(preferencesPath, { method: "PUT", headers, body: JSON.stringify(body) })).status).toBe(400);
    }
    expect((await app.request("/api/upgrade/versions?channel=beta", { headers })).status).toBe(400);
    expect((await app.request("/api/upgrade/versions?refresh=1", { headers })).status).toBe(400);
  });

  it("defaults off and persists both preference values across daemon service recreation, isolated by home", async () => {
    const first = appWith(standalone);
    expect(await (await first.app.request(preferencesPath, { headers: first.headers })).json()).toEqual({ automaticChecks: false });
    const save = (automaticChecks: boolean) =>
      first.app.request(preferencesPath, {
        method: "PUT",
        headers: first.headers,
        body: JSON.stringify({ automaticChecks }),
      });
    expect(await (await save(true)).json()).toEqual({ automaticChecks: true });
    const recreated = appWith(standalone, false, first.dir);
    expect(await (await recreated.app.request(preferencesPath, { headers: first.headers })).json()).toEqual({ automaticChecks: true });
    const other = appWith(standalone);
    expect(await (await other.app.request(preferencesPath, { headers: first.headers })).json()).toEqual({ automaticChecks: false });
    expect((await save(false)).status).toBe(200);
    expect(await (await recreated.app.request(preferencesPath, { headers: first.headers })).json()).toEqual({ automaticChecks: false });
  });

  it("reports a failed save and permits a retry after the filesystem obstruction is removed", async () => {
    const { app, headers, dir } = appWith(standalone);
    const path = join(dir, "state", "upgrade-preferences.json");
    mkdirSync(path, { recursive: true });
    const save = () => app.request(preferencesPath, { method: "PUT", headers, body: '{"automaticChecks":true}' });
    expect((await save()).status).toBe(500);
    rmSync(path, { recursive: true });
    expect(await (await app.request(preferencesPath, { headers })).json()).toEqual({ automaticChecks: false });
    expect((await save()).status).toBe(200);
  });

  it("shares the cached catalog and returns bounded semver-sorted results with availability and channel", async () => {
    const { app, headers, catalog, calls } = appWith(standalone);
    const release = catalog.releases[0];
    if (release === undefined) throw new Error("Missing release fixture");
    catalog.releases.push(...Array.from({ length: 40 }, (_, index) => ({ ...release, version: `1.0.${index}`, assets: [] })), {
      ...release,
      version: "2.0.0-rc.2",
      prerelease: true,
      assets: [],
    });
    const get = async (query: string) => {
      const res = await app.request(`/api/upgrade/versions${query}`, { headers });
      expect(res.headers.get("cache-control")).toBe("no-store");
      return (await res.json()) as Awaited<ReturnType<UpgradeService["versions"]>>;
    };
    await app.request("/api/upgrade/check", { headers });
    const stable = await get("");
    expect(stable.status).toBe("fresh");
    expect(stable.versions).toHaveLength(30);
    expect(stable.versions[0]).toMatchObject({ version: "1.1.0", available: true, relation: "newer", channel: "stable" });
    expect(stable.versions[1]).toMatchObject({ version: "1.0.39", available: false, reason: { code: "unsigned-release" } });
    expect((await get("?channel=prerelease")).versions[0]).toMatchObject({ version: "2.0.0-rc.2", channel: "prerelease" });
    expect(calls).toEqual({ list: 1, download: 0 });
  });

  it("distinguishes an empty fresh catalog, unavailable data and stale cached releases", async () => {
    const empty = appWith(standalone);
    empty.catalog.releases = [];
    const unavailable = appWith(standalone, true);
    const stale = appWith(standalone);
    const read = async ({ app, headers }: ReturnType<typeof appWith>) =>
      await (await app.request("/api/upgrade/versions", { headers })).json();
    expect(await read(empty)).toMatchObject({ status: "fresh", versions: [], reason: null });
    expect(await read(unavailable)).toMatchObject({ status: "unavailable", versions: [], reason: { code: "offline" } });
    await read(stale);
    stale.catalog.offline = true;
    await stale.upgrade.catalog.revalidate();
    expect(await read(stale)).toMatchObject({ status: "stale", versions: [{ version: "1.1.0" }], reason: { code: "offline" } });
  });
});

describe("GET /api/upgrade/check", () => {
  it("version responses expose the desktop apply path without enabling it", async () => {
    const { app, headers } = appWith({ ...standalone, kind: "desktop-sidecar", applyMechanism: "desktop", canApply: false });
    const response = await app.request("/api/version", { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ installation: { kind: "desktop-sidecar", applyMechanism: "desktop", canApply: false } });
  });

  it("requires authentication", async () => {
    const { app } = appWith(standalone);
    expect((await app.request("/api/upgrade/check")).status).toBe(401);
  });

  it("reports an available update with the installation capability", async () => {
    const { app, headers } = appWith(standalone);
    const body = (await (await app.request("/api/upgrade/check", { headers })).json()) as {
      availability: string;
      updateAvailable: boolean;
      latest: { version: string };
    };
    expect(body).toMatchObject({
      availability: "available",
      updateAvailable: true,
      latest: { version: "1.1.0" },
      installation: { canApply: true },
    });
  });

  it("works for unsupported installs and exposes manual guidance", async () => {
    const { app, headers } = appWith(source);
    const body = (await (await app.request("/api/upgrade/check?channel=stable", { headers })).json()) as { installation: Installation };
    expect(body.installation).toMatchObject({ kind: "source", canApply: false });
    expect(body.installation.manual?.steps).toEqual(["git pull"]);
  });

  it("is unknown when GitHub is unreachable and never claims up to date", async () => {
    const { app, headers } = appWith(standalone, true);
    const body = (await (await app.request("/api/upgrade/check", { headers })).json()) as {
      availability: string;
      reason: { code: string };
    };
    expect(body).toMatchObject({ availability: "unknown", reason: { code: "offline" } });
  });

  it("throttles manual refreshes and validates the channel", async () => {
    const { app, headers, calls } = appWith(standalone);
    await app.request("/api/upgrade/check", { headers });
    const refreshed = (await (await app.request("/api/upgrade/check?refresh=true", { headers })).json()) as { throttled: boolean };
    expect(refreshed.throttled).toBe(true);
    expect(calls.list).toBe(1);
    expect((await app.request("/api/upgrade/check?channel=beta", { headers })).status).toBe(400);
  });
});

describe("POST /api/upgrade/inspect", () => {
  it("returns a review token for an applicable target", async () => {
    const { app, headers } = appWith(standalone);
    const res = await app.request("/api/upgrade/inspect", { method: "POST", headers, body: JSON.stringify({}) });
    const body = (await res.json()) as { token: string | null; canApply: boolean; target: { version: string } };
    expect(body.canApply).toBe(true);
    expect(body.token).not.toBeNull();
    expect(body.target.version).toBe("1.1.0");
  });

  it("a dry-run preview never issues a token and writes nothing", async () => {
    const { app, headers } = appWith(standalone);
    const body = (await (
      await app.request("/api/upgrade/inspect", { method: "POST", headers, body: JSON.stringify({ preview: true }) })
    ).json()) as { token: string | null; canApply: boolean };
    expect(body).toMatchObject({ token: null, canApply: true });
  });

  it("unsupported installs get blockers and no token but the target is still described", async () => {
    const { app, headers } = appWith(source);
    const body = (await (await app.request("/api/upgrade/inspect", { method: "POST", headers, body: JSON.stringify({}) })).json()) as {
      token: string | null;
      blockers: { code: string }[];
      target: { version: string };
    };
    expect(body.token).toBeNull();
    expect(body.blockers.map((b) => b.code)).toContain("unsupported-installation");
    expect(body.target.version).toBe("1.1.0");
  });

  it("rejects unknown fields so no path, url or command can be supplied", async () => {
    const { app, headers } = appWith(standalone);
    for (const extra of [{ url: "https://x" }, { path: "/bin/sh" }, { command: "rm" }]) {
      expect((await app.request("/api/upgrade/inspect", { method: "POST", headers, body: JSON.stringify(extra) })).status).toBe(400);
    }
  });
});
