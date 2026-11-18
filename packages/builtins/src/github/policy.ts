import { minimatch } from "minimatch";
import type { GithubConfig } from "./config.js";

export interface MergeInput {
  ciGreen: boolean;
  reviewApproved: boolean;
  changesRequested?: boolean;
  verifyPassed: boolean;
  changedFiles: { path: string; additions: number; deletions: number }[];
}

export type MergeDecision = { allow: true } | { allow: false; reasons: string[] };

export function decideMerge(input: MergeInput, cfg: GithubConfig["merge"]): MergeDecision {
  const reasons: string[] = [];
  if (!cfg.auto) reasons.push("auto-merge disabled");
  if (!input.ciGreen) reasons.push("ci not green");
  if (cfg.requireReview && !input.reviewApproved) reasons.push("review not approved");
  if (input.changesRequested === true) reasons.push("changes requested");
  if (cfg.requireVerify && !input.verifyPassed) reasons.push("verify failed");
  const lines = input.changedFiles.reduce((n, f) => n + f.additions + f.deletions, 0);
  if (lines > cfg.maxDiffLines) reasons.push(`diff ${lines} > ${cfg.maxDiffLines} lines`);
  for (const f of input.changedFiles) {
    if (cfg.protectedPaths.some((p) => minimatch(f.path, p, { dot: true, matchBase: !p.includes("/") }))) {
      reasons.push(`protected path: ${f.path}`);
    }
  }
  return reasons.length ? { allow: false, reasons } : { allow: true };
}
