import semver from "semver";
import { z } from "zod";
import { type Channel, manifestChannel } from "./metadata.js";
import { GITHUB_API, type HttpOptions, RELEASE_REPOSITORY, SourceError, readCapped, request, responseError } from "./source.js";

export interface ReleaseAsset {
  name: string;
  size: number;
  url: string;
}

export interface ReleaseInfo {
  tag: string;
  version: string;
  prerelease: boolean;
  publishedAt: string | null;
  notesUrl: string;
  assets: ReleaseAsset[];
}

export type Listing = { status: "ok"; releases: ReleaseInfo[]; etag: string | undefined } | { status: "not-modified" };

export interface ReleaseSource {
  list(etag?: string): Promise<Listing>;
  download(asset: ReleaseAsset, maxBytes: number): Promise<Uint8Array>;
}

const RawRelease = z.object({
  tag_name: z.string(),
  draft: z.boolean(),
  prerelease: z.boolean(),
  published_at: z.string().nullable().optional(),
  html_url: z.string(),
  assets: z.array(z.object({ name: z.string(), size: z.number(), url: z.string() })),
});

export function parseReleases(raw: unknown): ReleaseInfo[] {
  const parsed = z.array(z.unknown()).safeParse(raw);
  if (!parsed.success) throw new SourceError("bad-response", "unexpected release listing");
  const out: ReleaseInfo[] = [];
  for (const item of parsed.data) {
    const release = RawRelease.safeParse(item);
    if (!release.success || release.data.draft || !release.data.tag_name.startsWith("v")) continue;
    const version = release.data.tag_name.slice(1);
    if (semver.valid(version) !== version) continue;
    out.push({
      tag: release.data.tag_name,
      version,
      prerelease: release.data.prerelease || semver.prerelease(version) !== null,
      publishedAt: release.data.published_at ?? null,
      notesUrl: release.data.html_url,
      assets: release.data.assets.map((asset) => ({ name: asset.name, size: asset.size, url: asset.url })),
    });
  }
  return out;
}

export function createGithubSource(options: HttpOptions, repository: string = RELEASE_REPOSITORY): ReleaseSource {
  return {
    async list(etag) {
      const headers: Record<string, string> = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
      if (etag !== undefined) headers["if-none-match"] = etag;
      const response = await request(options, `${GITHUB_API}/repos/${repository}/releases?per_page=100`, headers);
      if (response.status === 304) return { status: "not-modified" };
      if (!response.ok) throw await responseError(response);
      const body = await readCapped(response, 8 * 1024 * 1024);
      return {
        status: "ok",
        releases: parseReleases(JSON.parse(new TextDecoder().decode(body))),
        etag: response.headers.get("etag") ?? undefined,
      };
    },
    async download(asset, maxBytes) {
      const response = await request(options, asset.url, { accept: "application/octet-stream" });
      if (!response.ok) throw await responseError(response);
      return await readCapped(response, maxBytes);
    },
  };
}

export function latestFor(releases: readonly ReleaseInfo[], channel: Channel): ReleaseInfo | undefined {
  const eligible = releases.filter(
    (release) => channel === "prerelease" || (!release.prerelease && manifestChannel(release.version) === "stable"),
  );
  return [...eligible].sort((a, b) => semver.rcompare(a.version, b.version))[0];
}

export function releaseFor(releases: readonly ReleaseInfo[], version: string): ReleaseInfo | undefined {
  return releases.find((release) => release.version === version);
}

export interface CatalogError {
  code: string;
  message: string;
}

export type CatalogView =
  | { ok: true; releases: ReleaseInfo[]; checkedAt: number; stale: boolean; error: CatalogError | null; throttled: boolean }
  | { ok: false; error: CatalogError };

export interface CatalogOptions {
  ttlMs?: number;
  minRefreshMs?: number;
  now?: () => number;
}

export class ReleaseCatalog {
  private releases: ReleaseInfo[] | undefined;
  private etag: string | undefined;
  private checkedAt = 0;
  private attemptedAt: number | undefined;
  private inflight: Promise<void> | undefined;
  private lastError: CatalogError | null = null;
  private readonly ttlMs: number;
  private readonly minRefreshMs: number;
  private readonly now: () => number;

  constructor(
    private readonly source: ReleaseSource,
    options: CatalogOptions = {},
  ) {
    this.ttlMs = options.ttlMs ?? 6 * 3_600_000;
    this.minRefreshMs = options.minRefreshMs ?? 30_000;
    this.now = options.now ?? (() => Date.now());
  }

  async get(force = false): Promise<CatalogView> {
    const fresh = this.releases !== undefined && this.lastError === null && this.now() - this.checkedAt < this.ttlMs;
    const throttled = force && this.attemptedAt !== undefined && this.now() - this.attemptedAt < this.minRefreshMs;
    if (!(fresh && !force) && !throttled) await this.refresh();
    return this.view(throttled);
  }

  private view(throttled: boolean): CatalogView {
    if (this.releases === undefined) return { ok: false, error: this.lastError ?? { code: "unavailable", message: "no release data" } };
    return {
      ok: true,
      releases: this.releases,
      checkedAt: this.checkedAt,
      stale: this.lastError !== null,
      error: this.lastError,
      throttled,
    };
  }

  private refresh(): Promise<void> {
    this.inflight ??= this.load().finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  async revalidate(): Promise<CatalogView> {
    await this.refresh();
    return this.view(false);
  }

  private async load(): Promise<void> {
    this.attemptedAt = this.now();
    try {
      const listing = await this.source.list(this.etag);
      if (listing.status === "ok") {
        this.releases = listing.releases;
        this.etag = listing.etag;
      }
      this.checkedAt = this.now();
      this.lastError = null;
    } catch (error) {
      this.lastError =
        error instanceof SourceError
          ? { code: error.code, message: error.message }
          : { code: "bad-response", message: "release listing failed" };
    }
  }
}
