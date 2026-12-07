import { createHash, randomBytes } from "node:crypto";
import semver from "semver";
import { assetNameFor, releaseProblem } from "./check.js";
import { type PackFact, packFindings } from "./compatibility.js";
import type { Identity } from "./identity.js";
import { type Channel, MANIFEST_FILE, type Manifest, type ManifestAsset, SIGNATURE_FILE, selectAsset, verifyManifest } from "./metadata.js";
import { type ReleaseCatalog, type ReleaseInfo, type ReleaseSource, latestFor, releaseFor } from "./releases.js";
import { SourceError } from "./source.js";
import type { TrustedKey } from "./trust.js";

export interface Activity {
  running: number;
  queued: number;
  jobs: number;
}

export interface Issue {
  code: string;
  message: string;
}

export interface InspectionRequest {
  target: string | undefined;
  channel: Channel;
  preview: boolean;
  newerOnly?: boolean;
}

export interface InspectionDeps {
  identity: () => Identity;
  catalog: ReleaseCatalog;
  source: ReleaseSource;
  keys: readonly TrustedKey[];
  platform: string;
  arch: string;
  packFacts: () => PackFact[];
  activity: () => Activity;
  fingerprint: () => string;
  homeBytes: () => number;
  freeBytes: () => number | undefined;
  enabled: boolean;
  drainMs: number;
}

export interface InspectionView {
  token: string | null;
  expiresAt: number | null;
  digest: string;
  channel: Channel;
  current: { version: string; buildId: string; destination: string | null };
  target: { version: string; tag: string; notesUrl: string; asset: string | null; size: number | null; buildId: string | null } | null;
  verification: { signed: boolean; keyId: string | null };
  noop: boolean;
  canApply: boolean;
  blockers: Issue[];
  warnings: Issue[];
  packs: { blockers: number; warnings: number };
  drain: { active: Activity; deadlineMs: number; note: string };
  backup: { estimateBytes: number; freeBytes: number | null; scope: string; retention: string };
  rollback: string;
}

export interface Pinned {
  view: InspectionView;
  manifest: Manifest;
  asset: ManifestAsset;
  release: ReleaseInfo;
  fingerprint: string;
  newerOnly?: boolean;
}

const MAX_METADATA = 256 * 1024;
const BACKUP_MARGIN = 1.25;
const ROLLBACK_NOTE =
  "Automatic rollback restores the binary and the home snapshot only until the new version is committed. After it accepts work again, a failure puts the daemon in maintenance and recovery needs your confirmation because new data would be lost.";
const BACKUP_SCOPE =
  "Arise database, configuration, secrets, registries, scripts, skills, installed packs and quest outputs. OpenCode, browser profiles, discovery source snapshots, logs, caches, workdirs and unrelated files are left in place, not backed up or restored. Project .arise directories and external repositories are not touched.";
const BACKUP_RETENTION = "The two most recent complete upgrade snapshots plus any snapshot protecting an active operation are kept.";

function noRelease(version: string | undefined, channel: Channel): Issue {
  return version === undefined
    ? { code: "no-release", message: `no ${channel} release is available` }
    : { code: "unknown-target", message: `version ${version} is not a published release` };
}

export function normalizeTarget(raw: string): string | undefined {
  const version = raw.startsWith("v") ? raw.slice(1) : raw;
  return semver.valid(version) === version ? version : undefined;
}

function pick(request: InspectionRequest, releases: readonly ReleaseInfo[]): { release?: ReleaseInfo; issue?: Issue } {
  if (request.target === undefined) {
    const latest = latestFor(releases, request.channel);
    return latest === undefined ? { issue: noRelease(undefined, request.channel) } : { release: latest };
  }
  const version = normalizeTarget(request.target);
  if (version === undefined) return { issue: { code: "invalid-target", message: "the target must be an exact version such as 1.2.3" } };
  const release = releaseFor(releases, version);
  if (release === undefined) return { issue: noRelease(version, request.channel) };
  if (release.prerelease && request.channel !== "prerelease") {
    return {
      issue: { code: "channel-mismatch", message: `${release.tag} is a release candidate; choose the prerelease channel to install it` },
    };
  }
  return { release };
}

async function fetchManifest(deps: InspectionDeps, release: ReleaseInfo): Promise<{ manifest: Manifest; keyId: string } | Issue> {
  const find = (name: string) => release.assets.find((asset) => asset.name === name);
  const manifestAsset = find(MANIFEST_FILE);
  const signatureAsset = find(SIGNATURE_FILE);
  if (manifestAsset === undefined || signatureAsset === undefined) {
    return { code: "unsigned-release", message: `release ${release.tag} has no signed upgrade manifest; upgrade it manually` };
  }
  if (deps.keys.length === 0)
    return { code: "no-trusted-keys", message: "this build does not pin any release signing key, so no release can be verified" };
  try {
    const bytes = await deps.source.download(manifestAsset, MAX_METADATA);
    const signature = new TextDecoder().decode(await deps.source.download(signatureAsset, MAX_METADATA));
    const verified = verifyManifest(bytes, signature, deps.keys, { version: release.version });
    if (!verified.ok) return { code: `manifest-${verified.code}`, message: verified.message };
    const keyId: unknown = JSON.parse(signature)?.keyId;
    return { manifest: verified.manifest, keyId: typeof keyId === "string" ? keyId : "" };
  } catch (error) {
    if (error instanceof SourceError) return { code: `release-${error.code}`, message: error.message };
    return { code: "manifest-unreadable", message: "the upgrade manifest could not be read" };
  }
}

function compatibility(
  deps: InspectionDeps,
  manifest: Manifest,
  identity: Identity,
): { blockers: Issue[]; warnings: Issue[]; packs: InspectionView["packs"] } {
  const blockers: Issue[] = [];
  if (manifest.configVersion !== identity.configVersion) {
    blockers.push({
      code: "config-unsupported",
      message: `the target reads config version ${String(manifest.configVersion)} but this installation uses ${String(identity.configVersion)}; there is no automatic config migration`,
    });
  }
  if (manifest.schemaIndex < identity.schemaIndex) {
    blockers.push({ code: "schema-newer", message: "the database schema is newer than the target supports" });
  }
  const findings = packFindings(deps.packFacts(), manifest.apiVersion);
  const toIssue = (finding: (typeof findings)[number]): Issue => ({ code: "pack-incompatible", message: finding.message });
  blockers.push(...findings.filter((f) => f.effect === "blocker").map(toIssue));
  const warnings = findings.filter((f) => f.effect === "warning").map(toIssue);
  return { blockers, warnings, packs: { blockers: findings.filter((f) => f.effect === "blocker").length, warnings: warnings.length } };
}

function policyBlockers(deps: InspectionDeps, identity: Identity, release: ReleaseInfo): { blockers: Issue[]; noop: boolean } {
  const blockers: Issue[] = [];
  const compared = semver.compare(release.version, identity.productVersion);
  if (compared === 0) blockers.push({ code: "already-current", message: `already running ${release.version}` });
  if (!identity.installation.canApply) {
    blockers.push({
      code: "unsupported-installation",
      message: `this installation (${identity.installation.kind}) cannot be upgraded in place: ${identity.installation.reason}`,
    });
  }
  if (identity.installation.kind === "desktop-sidecar" || identity.installation.applyMechanism === "desktop") {
    blockers.push({
      code: "desktop-owned",
      message: "review and apply this desktop update through the owning shell, not the daemon updater",
    });
  }
  if (!deps.enabled) blockers.push({ code: "upgrade-disabled", message: "upgrades are disabled by server policy for this host" });
  const problem = releaseProblem(release, deps.platform, deps.arch);
  if (problem !== null && problem.code !== "unsigned-release") blockers.push(problem);
  return { blockers, noop: compared === 0 };
}

function space(
  deps: InspectionDeps,
  asset: ManifestAsset | undefined,
): { estimate: number; free: number | undefined; issue: Issue | undefined } {
  const estimate = deps.homeBytes();
  const free = deps.freeBytes();
  const need = Math.ceil(estimate * BACKUP_MARGIN) + (asset?.size ?? 0) * 3;
  if (free === undefined)
    return { estimate, free, issue: { code: "free-space-unknown", message: "free disk space could not be determined" } };
  if (free < need)
    return {
      estimate,
      free,
      issue: {
        code: "insufficient-space",
        message: `need about ${String(need)} bytes free for the snapshot and staging, ${String(free)} available`,
      },
    };
  return { estimate, free, issue: undefined };
}

function digestOf(parts: unknown): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export async function inspect(
  deps: InspectionDeps,
  request: InspectionRequest,
): Promise<{ pinned: Pinned | undefined; view: InspectionView }> {
  const identity = deps.identity();
  const context: Context = { deps, identity, request };
  const catalog = await deps.catalog.get();
  const empty = (issue: Issue): InspectionView =>
    finish(context, { blockers: [issue], warnings: [], packs: { blockers: 0, warnings: 0 } }, {}, false);
  if (!catalog.ok) return { pinned: undefined, view: empty({ code: `release-${catalog.error.code}`, message: catalog.error.message }) };
  const picked = pick(request, catalog.releases);
  if (picked.release === undefined) return { pinned: undefined, view: empty(picked.issue ?? noRelease(request.target, request.channel)) };
  const release = picked.release;
  const relation = semver.compare(release.version, identity.productVersion);
  if ((relation < 0 && request.target === undefined) || (relation <= 0 && request.newerOnly === true)) {
    return {
      pinned: undefined,
      view: empty({ code: "no-newer-release", message: "No newer release is available; select an exact version to downgrade." }),
    };
  }
  const policy = policyBlockers(deps, identity, release);
  const fetched = await fetchManifest(deps, release);
  const issues = {
    blockers: [...policy.blockers],
    warnings: catalog.stale ? [{ code: "stale-catalog", message: "release data is stale; it is revalidated before applying" }] : [],
    packs: { blockers: 0, warnings: 0 },
  };
  if (relation < 0)
    issues.warnings.push({
      code: "downgrade",
      message: "This installs an older daemon. Features added since this release may no longer be available.",
    });
  if ("code" in fetched) {
    issues.blockers.push(fetched);
    return { pinned: undefined, view: finish(context, issues, { release }, policy.noop) };
  }
  const asset = selectAsset(fetched.manifest, deps.platform, deps.arch);
  if (asset === undefined)
    issues.blockers.push({ code: "no-asset-for-platform", message: `the signed manifest has no ${deps.platform}-${deps.arch} asset` });
  const compat = compatibility(deps, fetched.manifest, identity);
  const room = space(deps, asset);
  issues.blockers.push(...compat.blockers, ...(room.issue === undefined ? [] : [room.issue]));
  issues.warnings.push(...compat.warnings);
  issues.packs = compat.packs;
  const fingerprint = deps.fingerprint();
  const view = finish(
    context,
    issues,
    { release, manifest: fetched.manifest, asset, keyId: fetched.keyId, room, fingerprint },
    policy.noop,
  );
  const pinned =
    asset === undefined
      ? undefined
      : {
          view,
          manifest: fetched.manifest,
          asset,
          release,
          fingerprint,
          newerOnly: request.newerOnly === true,
        };
  return { pinned, view };
}

interface Facts {
  release?: ReleaseInfo | undefined;
  manifest?: Manifest | undefined;
  asset?: ManifestAsset | undefined;
  keyId?: string | undefined;
  room?: ReturnType<typeof space> | undefined;
  fingerprint?: string | undefined;
}

interface Context {
  deps: InspectionDeps;
  identity: Identity;
  request: InspectionRequest;
}

function finish(
  context: Context,
  issues: { blockers: Issue[]; warnings: Issue[]; packs: InspectionView["packs"] },
  facts: Facts,
  noop: boolean,
): InspectionView {
  const { deps, identity, request } = context;
  const canApply = issues.blockers.length === 0 && facts.asset !== undefined;
  const estimate = facts.room?.estimate ?? deps.homeBytes();
  const target: InspectionView["target"] =
    facts.release === undefined
      ? null
      : {
          version: facts.release.version,
          tag: facts.release.tag,
          notesUrl: facts.release.notesUrl,
          asset: facts.asset?.name ?? assetNameFor(facts.release.version, deps.platform, deps.arch),
          size: facts.asset?.size ?? null,
          buildId: facts.asset?.buildId ?? null,
        };
  const digest = digestOf({
    target,
    blockers: issues.blockers,
    fingerprint: facts.fingerprint ?? null,
    manifest: facts.manifest ?? null,
    keyId: facts.keyId ?? null,
    newerOnly: request.newerOnly === true,
  });
  const issuesView = { ...issues };
  return {
    token: null,
    expiresAt: null,
    digest,
    channel: request.channel,
    current: { version: identity.productVersion, buildId: identity.buildId, destination: identity.installation.destination },
    target,
    verification: { signed: facts.manifest !== undefined, keyId: facts.keyId ?? null },
    noop,
    canApply,
    blockers: issuesView.blockers,
    warnings: issuesView.warnings,
    packs: issuesView.packs,
    drain: {
      active: deps.activity(),
      deadlineMs: deps.drainMs,
      note: "Running agents, scripts and jobs finish first; quests waiting on people or timers do not block the upgrade. If work does not finish before the deadline the upgrade is cancelled and everything resumes.",
    },
    backup: {
      estimateBytes: estimate,
      freeBytes: facts.room?.free ?? deps.freeBytes() ?? null,
      scope: BACKUP_SCOPE,
      retention: BACKUP_RETENTION,
    },
    rollback: ROLLBACK_NOTE,
  };
}

export class InspectionStore {
  private readonly entries = new Map<string, { pinned: Pinned; expiresAt: number }>();

  constructor(
    private readonly ttlMs = 600_000,
    private readonly max = 16,
    private readonly now: () => number = () => Date.now(),
  ) {}

  put(pinned: Pinned): InspectionView {
    const at = this.now();
    for (const [token, entry] of this.entries) if (entry.expiresAt <= at) this.entries.delete(token);
    while (this.entries.size >= this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    const token = randomBytes(24).toString("hex");
    const expiresAt = at + this.ttlMs;
    this.entries.set(token, { pinned, expiresAt });
    return { ...pinned.view, token, expiresAt };
  }

  take(token: string): Pinned | undefined {
    const entry = this.entries.get(token);
    if (entry === undefined) return undefined;
    this.entries.delete(token);
    return entry.expiresAt > this.now() ? entry.pinned : undefined;
  }
}
