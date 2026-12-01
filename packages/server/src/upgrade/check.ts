import semver from "semver";
import type { Identity } from "./identity.js";
import { type Channel, MANIFEST_FILE, SIGNATURE_FILE } from "./metadata.js";
import { type CatalogView, type ReleaseCatalog, type ReleaseInfo, latestFor } from "./releases.js";

export type Availability = "available" | "up-to-date" | "unknown" | "unavailable";

export interface CheckView {
  channel: Channel;
  current: { version: string; buildId: string };
  installation: Identity["installation"];
  availability: Availability;
  updateAvailable: boolean;
  latest: { version: string; tag: string; prerelease: boolean; publishedAt: string | null; notesUrl: string; signed: boolean } | null;
  checkedAt: number | null;
  stale: boolean;
  throttled: boolean;
  reason: { code: string; message: string } | null;
}

export interface CheckDeps {
  identity: () => Identity;
  catalog: ReleaseCatalog;
  platform: string;
  arch: string;
}

export function assetNameFor(version: string, platform: string, arch: string): string {
  return `arise-${version}-${platform}-${arch}.tar.gz`;
}

export function releaseProblem(release: ReleaseInfo, platform: string, arch: string): { code: string; message: string } | null {
  const names = new Set(release.assets.map((asset) => asset.name));
  if (!names.has(MANIFEST_FILE) || !names.has(SIGNATURE_FILE)) {
    return { code: "unsigned-release", message: `release ${release.tag} has no signed upgrade manifest; upgrade it manually` };
  }
  if (!names.has(assetNameFor(release.version, platform, arch))) {
    return { code: "no-asset-for-platform", message: `release ${release.tag} has no ${platform}-${arch} CLI archive` };
  }
  return null;
}

function base(deps: CheckDeps, channel: Channel): CheckView {
  const identity = deps.identity();
  return {
    channel,
    current: { version: identity.productVersion, buildId: identity.buildId },
    installation: identity.installation,
    availability: "unknown",
    updateAvailable: false,
    latest: null,
    checkedAt: null,
    stale: false,
    throttled: false,
    reason: null,
  };
}

function judge(view: CheckView, catalog: Extract<CatalogView, { ok: true }>, deps: CheckDeps): CheckView {
  const out: CheckView = {
    ...view,
    checkedAt: catalog.checkedAt,
    stale: catalog.stale,
    throttled: catalog.throttled,
    reason: catalog.error,
  };
  const latest = latestFor(catalog.releases, view.channel);
  if (latest === undefined) {
    return { ...out, reason: out.reason ?? { code: "no-releases", message: `no ${view.channel} release has been published` } };
  }
  const problem = releaseProblem(latest, deps.platform, deps.arch);
  const signed = problem?.code !== "unsigned-release";
  const summary = {
    version: latest.version,
    tag: latest.tag,
    prerelease: latest.prerelease,
    publishedAt: latest.publishedAt,
    notesUrl: latest.notesUrl,
    signed,
  };
  if (!semver.gt(latest.version, view.current.version)) return { ...out, availability: "up-to-date", latest: summary };
  if (problem !== null) return { ...out, availability: "unavailable", updateAvailable: true, latest: summary, reason: problem };
  return { ...out, availability: "available", updateAvailable: true, latest: summary };
}

export async function runCheck(deps: CheckDeps, channel: Channel, force = false): Promise<CheckView> {
  const view = base(deps, channel);
  const catalog = await deps.catalog.get(force);
  if (!catalog.ok) return { ...view, reason: catalog.error };
  return judge(view, catalog, deps);
}
