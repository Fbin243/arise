import { createHash } from "node:crypto";
import { readFileSync, statSync, statfsSync } from "node:fs";
import type { QuestService } from "../app/quest-service.js";
import { userConfigPath } from "../infra/config-files.js";
import { inventoryHome } from "./backup-scope.js";
import { type CheckView, runCheck } from "./check.js";
import { collectPackFacts } from "./compatibility.js";
import type { Identity } from "./identity.js";
import { type Activity, InspectionStore, type InspectionView, inspect } from "./inspection.js";
import type { Channel } from "./metadata.js";
import { ReleaseCatalog, type ReleaseSource, createGithubSource } from "./releases.js";
import { type Fetch, TOKEN_ENV } from "./source.js";
import { TRUSTED_RELEASE_KEYS, type TrustedKey } from "./trust.js";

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

function fileText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function binaryStamp(path: string | null): string {
  if (path === null) return "none";
  try {
    const stat = statSync(path);
    return `${String(stat.size)}:${String(stat.mtimeMs)}:${String(stat.ino)}`;
  } catch {
    return "missing";
  }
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
    const config = fileText(userConfigPath(this.options.home));
    const binary = binaryStamp(this.options.identity().installation.destination);
    return createHash("sha256")
      .update(`${binary}\0${config}\0${facts}\0${String(this.options.identity().schemaIndex)}`)
      .digest("hex");
  }

  check(channel: Channel, force: boolean): Promise<CheckView> {
    return runCheck({ identity: this.options.identity, catalog: this.catalog, platform: this.platform, arch: this.arch }, channel, force);
  }

  async inspect(target: string | undefined, channel: Channel, preview: boolean): Promise<InspectionView> {
    const result = await inspect(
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
      { target, channel, preview },
    );
    if (preview || result.pinned === undefined || !result.view.canApply) return result.view;
    return this.inspections.put(result.pinned);
  }
}
