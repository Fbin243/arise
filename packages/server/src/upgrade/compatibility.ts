import semver from "semver";
import type { QuestService } from "../app/quest-service.js";

export interface PackFact {
  scope: string;
  id: string;
  version: string;
  tier: "builtin" | "user" | "project";
  enabled: boolean;
  invalid: boolean;
  arise: string;
}

export interface PackFinding {
  scope: string;
  id: string;
  version: string;
  arise: string;
  effect: "blocker" | "warning";
  message: string;
}

function stateOf(fact: PackFact, active: boolean): string {
  if (active) return "is active";
  return fact.invalid ? "is invalid" : "is disabled";
}

export function packFindings(facts: readonly PackFact[], targetApi: number): PackFinding[] {
  const out: PackFinding[] = [];
  for (const fact of facts) {
    if (fact.tier === "builtin" || semver.satisfies(`${String(targetApi)}.0.0`, fact.arise)) continue;
    const active = fact.enabled && !fact.invalid;
    const state = stateOf(fact, active);
    out.push({
      scope: fact.scope,
      id: fact.id,
      version: fact.version,
      arise: fact.arise,
      effect: active ? "blocker" : "warning",
      message: `pack ${fact.id}@${fact.version} (${fact.scope}) ${state} and needs arise ${fact.arise}, which API ${String(targetApi)} does not satisfy`,
    });
  }
  return out;
}

export function collectPackFacts(engine: QuestService): PackFact[] {
  const seen = new Set<string>();
  const facts: PackFact[] = [];
  const add = (scope: string, packs: QuestService["config"]["basePacks"]): void => {
    for (const pack of packs) {
      const key = `${pack.tier}:${pack.tier === "project" ? scope : ""}:${pack.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      facts.push({
        scope: pack.tier === "project" ? scope : pack.tier,
        id: pack.id,
        version: pack.version,
        tier: pack.tier,
        enabled: pack.enabled,
        invalid: pack.problems.length > 0,
        arise: pack.manifest.arise,
      });
    }
  };
  add("user", engine.config.basePacks);
  for (const repo of engine.config.repos.values()) add(`project ${repo.name}`, repo.packs);
  return facts;
}
