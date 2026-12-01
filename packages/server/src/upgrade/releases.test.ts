import { describe, expect, test } from "bun:test";
import {
  type Listing,
  ReleaseCatalog,
  type ReleaseInfo,
  type ReleaseSource,
  createGithubSource,
  latestFor,
  parseReleases,
  releaseFor,
} from "./releases.js";
import { type Fetch, SourceError } from "./source.js";

function raw(tag: string, extra: Record<string, unknown> = {}) {
  return {
    tag_name: tag,
    draft: false,
    prerelease: tag.includes("-"),
    published_at: "2026-01-01T00:00:00Z",
    html_url: `https://github.com/o/r/releases/tag/${tag}`,
    assets: [],
    ...extra,
  };
}

function info(version: string): ReleaseInfo {
  return { tag: `v${version}`, version, prerelease: version.includes("-"), publishedAt: null, notesUrl: "", assets: [] };
}

describe("parseReleases", () => {
  test("drops drafts, non-version tags and malformed entries", () => {
    const parsed = parseReleases([
      raw("v1.0.0"),
      raw("v2.0.0", { draft: true }),
      raw("nightly"),
      raw("v1.x"),
      { nope: 1 },
      raw("v1.1.0-rc.1"),
    ]);
    expect(parsed.map((release) => release.version)).toEqual(["1.0.0", "1.1.0-rc.1"]);
    expect(parsed[1]?.prerelease).toBe(true);
  });

  test("rejects a body that is not a list", () => {
    expect(() => parseReleases({})).toThrow(SourceError);
  });

  test("keeps asset API urls", () => {
    const [release] = parseReleases([
      raw("v1.0.0", { assets: [{ name: "a.tar.gz", size: 3, url: "https://api.github.com/a/1", extra: 1 }] }),
    ]);
    expect(release?.assets).toEqual([{ name: "a.tar.gz", size: 3, url: "https://api.github.com/a/1" }]);
  });
});

describe("selecting the latest release", () => {
  const releases = [info("1.0.0"), info("1.1.0-rc.1"), info("1.1.0-rc.2"), info("1.0.1"), info("1.10.0-rc.1"), info("1.2.0")];

  test("stable never picks a release candidate and orders by semver, not by string", () => {
    expect(latestFor(releases, "stable")?.version).toBe("1.2.0");
    expect(latestFor([info("1.9.0"), info("1.10.0")], "stable")?.version).toBe("1.10.0");
  });

  test("prerelease picks the highest of stable and candidates", () => {
    expect(latestFor(releases, "prerelease")?.version).toBe("1.10.0-rc.1");
    expect(latestFor([info("1.0.0-rc.3"), info("1.0.0")], "prerelease")?.version).toBe("1.0.0");
  });

  test("returns nothing when no release qualifies", () => {
    expect(latestFor([info("1.0.0-rc.1")], "stable")).toBeUndefined();
    expect(latestFor([], "prerelease")).toBeUndefined();
  });

  test("finds an exact version", () => {
    expect(releaseFor(releases, "1.0.1")?.tag).toBe("v1.0.1");
    expect(releaseFor(releases, "9.9.9")).toBeUndefined();
  });
});

describe("createGithubSource", () => {
  function source(fetch: Fetch) {
    return createGithubSource({ fetch, token: () => "t", timeoutMs: 1000 }, "o/r");
  }

  test("lists releases with an ETag and honours not-modified", async () => {
    const seen: (string | null)[] = [];
    const fetch: Fetch = (url, init) => {
      expect(url).toBe("https://api.github.com/repos/o/r/releases?per_page=100");
      const etag = new Headers(init?.headers).get("if-none-match");
      seen.push(etag);
      return Promise.resolve(
        etag === null ? Response.json([raw("v1.0.0")], { headers: { etag: '"abc"' } }) : new Response(null, { status: 304 }),
      );
    };
    const s = source(fetch);
    const first = await s.list();
    expect(first.status === "ok" && first.etag).toBe('"abc"');
    expect(await s.list('"abc"')).toEqual({ status: "not-modified" });
    expect(seen).toEqual([null, '"abc"']);
  });

  test("turns failures into typed errors", async () => {
    const failing = (status: number) => source(() => Promise.resolve(new Response(null, { status })));
    for (const [status, code] of [
      [401, "unauthorized"],
      [404, "not-found"],
      [429, "rate-limited"],
      [500, "bad-response"],
    ] as const) {
      const error = await failing(status)
        .list()
        .catch((e: unknown) => e);
      expect(error instanceof SourceError && error.code).toBe(code);
    }
  });

  test("downloads an asset with an octet-stream request within the cap", async () => {
    const seen = { accept: "" };
    const s = source((_url, init) => {
      seen.accept = new Headers(init?.headers).get("accept") ?? "";
      return Promise.resolve(new Response("data"));
    });
    expect(new TextDecoder().decode(await s.download({ name: "a", size: 4, url: "https://api.github.com/a" }, 10))).toBe("data");
    expect(seen.accept).toBe("application/octet-stream");
    const error = await failing404()
      .download({ name: "a", size: 4, url: "https://api.github.com/a" }, 10)
      .catch((e: unknown) => e);
    expect(error instanceof SourceError && error.code).toBe("not-found");
  });
});

function failing404() {
  return createGithubSource(
    { fetch: () => Promise.resolve(new Response(null, { status: 404 })), token: () => undefined, timeoutMs: 1000 },
    "o/r",
  );
}

describe("ReleaseCatalog", () => {
  function counting(results: (Listing | SourceError)[]) {
    let calls = 0;
    const etags: (string | undefined)[] = [];
    const source: ReleaseSource = {
      list(etag) {
        etags.push(etag);
        const next = results[Math.min(calls, results.length - 1)];
        calls += 1;
        if (next instanceof SourceError) return Promise.reject(next);
        return Promise.resolve(next ?? { status: "not-modified" });
      },
      download: () => Promise.resolve(new Uint8Array()),
    };
    return { source, calls: () => calls, etags };
  }

  test("caches inside the TTL, then revalidates with the ETag", async () => {
    let now = 1000;
    const c = counting([{ status: "ok", releases: [info("1.0.0")], etag: "e1" }, { status: "not-modified" }]);
    const catalog = new ReleaseCatalog(c.source, { ttlMs: 100, now: () => now });
    await catalog.get();
    await catalog.get();
    expect(c.calls()).toBe(1);
    now += 200;
    const view = await catalog.get();
    expect(c.calls()).toBe(2);
    expect(c.etags).toEqual([undefined, "e1"]);
    expect(view.ok && view.releases).toHaveLength(1);
  });

  test("shares one request between concurrent callers", async () => {
    const c = counting([{ status: "ok", releases: [info("1.0.0")], etag: undefined }]);
    const catalog = new ReleaseCatalog(c.source);
    await Promise.all([catalog.get(), catalog.get(), catalog.get()]);
    expect(c.calls()).toBe(1);
  });

  test("keeps stale data with the error when a refresh fails", async () => {
    let now = 0;
    const c = counting([{ status: "ok", releases: [info("1.0.0")], etag: undefined }, new SourceError("offline", "down")]);
    const catalog = new ReleaseCatalog(c.source, { ttlMs: 10, minRefreshMs: 0, now: () => now });
    await catalog.get();
    now = 100;
    const view = await catalog.get();
    expect(view).toMatchObject({ ok: true, stale: true, error: { code: "offline" } });
  });

  test("reports an error when nothing was ever loaded", async () => {
    const catalog = new ReleaseCatalog(counting([new SourceError("unauthorized", "no")]).source);
    expect(await catalog.get()).toEqual({ ok: false, error: { code: "unauthorized", message: "no" } });
    const other = new ReleaseCatalog({ list: () => Promise.reject(new Error("boom")), download: () => Promise.resolve(new Uint8Array()) });
    expect(await other.get()).toMatchObject({ ok: false, error: { code: "bad-response" } });
  });

  test("throttles manual refreshes", async () => {
    let now = 0;
    const c = counting([{ status: "ok", releases: [info("1.0.0")], etag: undefined }]);
    const catalog = new ReleaseCatalog(c.source, { minRefreshMs: 1000, now: () => now });
    await catalog.get();
    const throttled = await catalog.get(true);
    expect(throttled).toMatchObject({ ok: true, throttled: true });
    expect(c.calls()).toBe(1);
    now = 2000;
    expect(await catalog.get(true)).toMatchObject({ throttled: false });
    expect(c.calls()).toBe(2);
  });
});
