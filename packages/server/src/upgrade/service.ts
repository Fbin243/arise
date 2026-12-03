import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statfsSync } from "node:fs";
import { dirname, join } from "node:path";
import semver from "semver";
import { z } from "zod";
import type { QuestService } from "../app/quest-service.js";
import { configurationFingerprint } from "./fingerprint.js";
import { inventoryHome } from "./backup-scope.js";
import { type CheckView, releaseProblem, runCheck } from "./check.js";
import { collectPackFacts } from "./compatibility.js";
import { fsyncPath, writeAtomic } from "./fsio.js";
import type { Identity } from "./identity.js";
import { type Activity, InspectionStore, type InspectionView, inspect } from "./inspection.js";
import { type Channel, manifestChannel } from "./metadata.js";
import { ReleaseCatalog, type ReleaseInfo, type ReleaseSource, createGithubSource } from "./releases.js";
import { type Fetch, TOKEN_ENV } from "./source.js";
import { binaryStamp } from "./swap.js";
import { TRUSTED_RELEASE_KEYS, type TrustedKey } from "./trust.js";

export const upgradePreferences = z.strictObject({ automaticChecks: z.boolean() });
type Preferences = z.infer<typeof upgradePreferences>;
const MAX_VERSIONS = 30;

export interface UpgradeOptions {
  engine: QuestService;
  home: string;
  identity: () => Identity;
  enabled: boolean;
  drainMs: number;
  activity: () => Activity;
  fetch?: Fetch;
  source?: ReleaseSource;
  keys?: readonly TrustedKey[];
  platform?: string;
  arch?: string;
}

function freeBytes(path: string): number | undefined {
  try {
    const stat = statfsSync(path);
    return Number(stat.bavail) * Number(stat.bsize);
  } catch {
    return undefined;
  }
}

export class UpgradeService {
  readonly inspections = new InspectionStore();
  readonly catalog: ReleaseCatalog;
  readonly source: ReleaseSource;

  constructor(readonly options: UpgradeOptions) {
    this.source =
      options.source ??
      createGithubSource({
        fetch: options.fetch ?? ((url, init) => fetch(url, init)),
        token: () => options.engine.env(TOKEN_ENV),
        timeoutMs: 15_000,
      });
    this.catalog = new ReleaseCatalog(this.source);
  }

  get platform(): string {
    return this.options.platform ?? process.platform;
  }

  get arch(): string {
    return this.options.arch ?? process.arch;
  }

  fingerprint(): string {
    const facts = JSON.stringify(collectPackFacts(this.options.engine).map((fact) => [fact.scope, fact.id, fact.version, fact.enabled]));
    const config = configurationFingerprint(this.options.engine, this.options.home);
    const binary = binaryStamp(this.options.identity().installation.destination);
    return createHash("sha256")
      .update(`${binary}\0${config}\0${facts}\0${String(this.options.identity().schemaIndex)}`)
      .digest("hex");
  }

  check(channel: Channel, force: boolean): Promise<CheckView> {
    return runCheck({ identity: this.options.identity, catalog: this.catalog, platform: this.platform, arch: this.arch }, channel, force);
  }

  async versions(channel: Channel, force: boolean) {
    const catalog = await this.catalog.get(force);
    if (!catalog.ok) return { status: "unavailable" as const, versions: [], checkedAt: null, reason: catalog.error };
    const identity = this.options.identity();
    const versions = catalog.releases
      .filter((release) => channel === "prerelease" || releaseChannel(release) === "stable")
      .sort((left, right) => semver.rcompare(left.version, right.version))
      .slice(0, MAX_VERSIONS)
      .map((release) => this.versionEntry(release, identity));
    return {
      status: catalog.stale ? ("stale" as const) : ("fresh" as const),
      versions,
      checkedAt: catalog.checkedAt,
      reason: catalog.error,
    };
  }

  private versionEntry(release: ReleaseInfo, identity: Identity) {
    const compared = semver.compare(release.version, identity.productVersion);
    const releaseIssue = releaseProblem(release, this.platform, this.arch);
    const reason = releaseIssue ?? this.installationProblem(identity);
    return {
      version: release.version,
      channel: releaseChannel(release),
      notesUrl: release.notesUrl,
      relation: versionRelation(compared),
      available: reason === null,
      reason,
    };
  }

  private installationProblem(identity: Identity) {
    if (!identity.installation.canApply) return { code: "unsupported-installation", message: identity.installation.reason };
    if (!this.options.enabled) return { code: "upgrade-disabled", message: "Upgrades are disabled by daemon policy." };
    if ((this.options.keys ?? TRUSTED_RELEASE_KEYS).length === 0) {
      return { code: "no-trusted-keys", message: "This daemon has no trusted release signing keys." };
    }
    return null;
  }

  private get preferencesPath(): string {
    return join(this.options.home, "state", "upgrade-preferences.json");
  }

  preferences(): Preferences {
    try {
      return upgradePreferences.parse(JSON.parse(readFileSync(this.preferencesPath, "utf8")));
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return { automaticChecks: false };
      throw error;
    }
  }

  setPreferences(value: Preferences): Preferences {
    const parent = dirname(this.preferencesPath);
    mkdirSync(parent, { recursive: true, mode: 0o700 });
    const temp = mkdtempSync(join(parent, ".upgrade-preferences-"));
    try {
      const file = join(temp, "preferences.json");
      writeAtomic(file, JSON.stringify(value));
      renameSync(file, this.preferencesPath);
      fsyncPath(parent);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
    return value;
  }

  resolve(target: string | undefined, channel: Channel, newerOnly = false): ReturnType<typeof inspect> {
    return inspect(
      {
        identity: this.options.identity,
        catalog: this.catalog,
        source: this.source,
        keys: this.options.keys ?? TRUSTED_RELEASE_KEYS,
        platform: this.platform,
        arch: this.arch,
        packFacts: () => collectPackFacts(this.options.engine),
        activity: this.options.activity,
        fingerprint: () => this.fingerprint(),
        homeBytes: () => inventoryHome(this.options.home).bytes,
        freeBytes: () => freeBytes(this.options.home),
        enabled: this.options.enabled,
        drainMs: this.options.drainMs,
      },
      { target, channel, preview: true, newerOnly },
    );
  }

  async inspect(target: string | undefined, channel: Channel, preview: boolean, newerOnly = false): Promise<InspectionView> {
    const result = await this.resolve(target, channel, newerOnly);
    if (preview || result.pinned === undefined || !result.view.canApply) return result.view;
    return this.inspections.put(result.pinned);
  }
}

function releaseChannel(release: ReleaseInfo): Channel {
  return release.prerelease ? "prerelease" : manifestChannel(release.version);
}

function versionRelation(compared: number): "older" | "current" | "newer" {
  if (compared < 0) return "older";
  return compared === 0 ? "current" : "newer";
}
