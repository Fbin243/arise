import { checkDatabaseFile } from "@arise/core";
import type { MaintenanceGate } from "../app/maintenance.js";
import type { QuestService } from "../app/quest-service.js";
import type { Identity } from "./identity.js";
import { type Readiness, proofOf } from "./worker-types.js";

export interface BootUpgrade {
  operation: string;
  nonce: string;
}

export function registryProblems(engine: QuestService): string[] {
  const problems = [...engine.config.baseProblems, ...engine.config.basePacks.flatMap((pack) => pack.problems)];
  for (const repo of engine.config.repos.values()) problems.push(...repo.problems, ...repo.packs.flatMap((pack) => pack.problems));
  return [...new Set(problems)].sort();
}

export interface ReadinessInput {
  engine: QuestService;
  gate: MaintenanceGate;
  identity: Identity;
  boot: BootUpgrade | undefined;
  dbPath: string;
  assetsOk: () => boolean;
}

function integrity(path: string): { integrity: string; schemaIndex: number } {
  try {
    return checkDatabaseFile(path, "quick");
  } catch (error) {
    return { integrity: error instanceof Error ? error.message : String(error), schemaIndex: 0 };
  }
}

export function buildReadiness(input: ReadinessInput): Readiness {
  const { identity, boot, gate } = input;
  const db = integrity(input.dbPath);
  return {
    phase: gate.phase,
    operation: boot?.operation ?? null,
    proof: boot === undefined ? null : proofOf(boot.nonce, identity.bootId),
    bootId: identity.bootId,
    productVersion: identity.productVersion,
    buildId: identity.buildId,
    schemaIndex: db.schemaIndex,
    integrity: db.integrity,
    problems: registryProblems(input.engine),
    assetsOk: input.assetsOk(),
  };
}
