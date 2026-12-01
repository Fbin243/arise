import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActivityHub } from "../infra/activity.js";
import { ChangeBroadcaster } from "../infra/cdc.js";
import { setup } from "../app/test-support.js";
import { createIdentity } from "../upgrade/identity.js";
import type { Installation } from "../upgrade/installation.js";
import { MANIFEST_FILE, SIGNATURE_FILE } from "../upgrade/metadata.js";
import type { ReleaseSource } from "../upgrade/releases.js";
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
  canApply: false,
  reason: "source-checkout",
  destination: null,
  manual: { title: "t", steps: ["git pull"], doc: "d" },
};
const standalone: Installation = { kind: "standalone-binary", canApply: true, reason: "ok", destination: "/u/arise", manual: null };

function appWith(installation: Installation, offline = false) {
  const ctx = setup();
  const dir = mkdtempSync(join(tmpdir(), "arise-upgrade-route-"));
  closers.push(() => rmSync(dir, { recursive: true, force: true }));
  closers.push(() => ctx.engine.close());
  const signed = signedFixture(sampleManifest({ assets: [{ ...sampleManifest().assets[0]!, name: "arise-1.1.0-darwin-arm64.tar.gz" }] }));
  const calls = { list: 0, download: 0 };
  const names = ["arise-1.1.0-darwin-arm64.tar.gz", MANIFEST_FILE, SIGNATURE_FILE];
  const releaseSource: ReleaseSource = {
    list: () => {
      calls.list += 1;
      if (offline) return Promise.reject(new SourceError("offline", "down"));
      return Promise.resolve({
        status: "ok",
        etag: undefined,
        releases: [
          {
            tag: "v1.1.0",
            version: "1.1.0",
            prerelease: false,
            publishedAt: null,
            notesUrl: "https://n",
            assets: names.map((name) => ({ name, size: 1, url: `https://api.github.com/${name}` })),
          },
        ],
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
  return { app, headers, calls, upgrade };
}

describe("GET /api/upgrade/check", () => {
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
