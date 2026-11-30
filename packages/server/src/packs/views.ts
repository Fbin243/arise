import type { FileChange } from "./diff.js";
import type { LoadedPack } from "./discover.js";
import type { Inspection } from "./manager.js";
import type { ChangeStatus } from "./stage.js";
import type { TrustReport } from "./trust.js";

export interface PlannedView {
  id: string;
  version: string;
  source: string;
  commit: string | null;
  hash: string;
  status: ChangeStatus;
  previous: string | null;
  explicit: boolean;
  dependencies: Record<string, string>;
  report: TrustReport;
  changes: FileChange[];
}

export interface InspectionView {
  token: string;
  intent: Inspection["intent"];
  scope: Inspection["scope"]["kind"];
  problems: string[];
  packs: PlannedView[];
}

export interface PackView {
  id: string;
  version: string;
  tier: LoadedPack["tier"];
  origin: string;
  enabled: boolean;
  status: "active" | "disabled" | "invalid";
  problems: string[];
  warnings: string[];
  description: string;
  arise: string;
  permissions: LoadedPack["manifest"]["permissions"];
  requires: LoadedPack["manifest"]["requires"];
  configSchema: Record<string, unknown> | null;
  config: Record<string, unknown>;
  provides: Record<string, string[]>;
  source: string | null;
  commit: string | null;
  hash: string | null;
  explicit: boolean;
  dependencies: Record<string, string>;
}

export function inspectionView(inspection: Inspection): InspectionView {
  return {
    token: inspection.token,
    intent: inspection.intent,
    scope: inspection.scope.kind,
    problems: inspection.problems,
    packs: inspection.packs.map((pack) => ({
      id: pack.id,
      version: pack.version,
      source: pack.source,
      commit: pack.commit,
      hash: pack.hash,
      status: pack.status,
      previous: pack.previous,
      explicit: pack.explicit,
      dependencies: pack.dependencies,
      report: pack.report,
      changes: pack.changes,
    })),
  };
}
