import { createHash } from "node:crypto";
import { type SourceOptions, type Fetched, discard, fetchPack } from "./source.js";
import { type PackSpec, specText } from "./spec.js";
import type { FileChange } from "./diff.js";
import type { Manifest } from "./manifest.js";
import { type InspectContext, type TrustReport, inspectDir } from "./trust.js";
import { PackError, hashTree } from "./tree.js";

export interface StageContext {
  source: SourceOptions;
  inspect: InspectContext;
}

export type ChangeStatus = "new" | "update" | "reinstall" | "unchanged";

export interface PlannedPack {
  id: string;
  version: string;
  source: string;
  commit: string | null;
  hash: string;
  stage: string;
  root: string;
  ownership: Fetched["ownership"];
  manifest: Manifest;
  report: TrustReport;
  explicit: boolean;
  dependencies: Record<string, string>;
  status: ChangeStatus;
  previous: string | null;
  changes: FileChange[];
}

export async function stagePack(spec: PackSpec, ctx: StageContext, pin: string | null = null): Promise<PlannedPack> {
  const fetched = await fetchPack(spec, ctx.source, pin);
  try {
    const { manifest, report, problems } = inspectDir(fetched.dir, ctx.inspect);
    if (manifest === undefined || report === undefined) throw new PackError(problems.join("; "));
    return {
      id: manifest.id,
      version: manifest.version,
      source: specText(spec),
      commit: fetched.commit,
      hash: hashTree(fetched.dir),
      stage: fetched.dir,
      root: fetched.root,
      ownership: fetched.ownership,
      manifest,
      report,
      explicit: true,
      dependencies: {},
      status: "new",
      previous: null,
      changes: [],
    };
  } catch (error) {
    discard(fetched);
    throw error;
  }
}

export function discardPlanned(packs: readonly Pick<PlannedPack, "root" | "ownership">[]): void {
  for (const pack of packs) discard(pack);
}

export function tokenOf(scope: string, packs: readonly Pick<PlannedPack, "id" | "version" | "hash">[]): string {
  const lines = packs.map((pack) => `${pack.id}@${pack.version}@${pack.hash}`).sort();
  return `sha256:${createHash("sha256")
    .update(`${scope}\n${lines.join("\n")}`)
    .digest("hex")}`;
}
