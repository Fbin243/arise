import { isDeepStrictEqual } from "node:util";
import { attribute } from "./attribute";
import type { Run } from "./build";

function diff<T>(a: T[], b: T[], key: (item: T) => string) {
  const first = new Map(a.map((item) => [key(item), item]));
  const second = new Map(b.map((item) => [key(item), item]));
  return {
    onlyA: [...first.keys()].filter((id) => !second.has(id)),
    onlyB: [...second.keys()].filter((id) => !first.has(id)),
    changed: [...first.keys()].filter((id) => second.has(id) && !isDeepStrictEqual(first.get(id), second.get(id))),
  };
}

export function compare(a: Run, b: Run) {
  const differences = {
    metadata: diff(Object.entries(a.metadata), Object.entries(b.metadata), ([key]) => key),
    settings: diff(Object.entries(a.inventory.settings), Object.entries(b.inventory.settings), ([key]) => key),
    scriptRoots: diff(a.measurement.roots.scripts, b.measurement.roots.scripts, (file) => file),
    modulepreloadRoots: diff(a.measurement.roots.modulepreloads, b.measurement.roots.modulepreloads, (file) => file),
    initialFiles: diff(a.measurement.initial.files, b.measurement.initial.files, (file) => file),
    distFiles: diff(a.measurement.dist.files, b.measurement.dist.files, ({ file }) => file),
    manifest: diff(Object.entries(a.manifest), Object.entries(b.manifest), ([key]) => key),
    chunks: diff(a.inventory.chunks, b.inventory.chunks, ({ file }) => file),
    sources: diff(a.inventory.sources, b.inventory.sources, ({ id }) => id),
  };
  const identical = Object.values(differences).every(({ onlyA, onlyB, changed }) => onlyA.length + onlyB.length + changed.length === 0);
  const attributionA = attribute(a.inventory, a.measurement);
  const attributionB = attribute(b.inventory, b.measurement);
  const candidatesAgree = isDeepStrictEqual(attributionA.candidates, attributionB.candidates);
  return { identical, differences, candidatesAgree, attribution: { a: attributionA, b: attributionB } };
}

export function checkReport(report: unknown, comparison: ReturnType<typeof compare>): void {
  if (typeof report !== "object" || report === null) throw new Error("Missing report");
  if (!("decision" in report) || !("firstConfigVisitTradeoff" in report) || !("candidates" in report)) {
    throw new Error("Report requires decision, firstConfigVisitTradeoff and candidates fields");
  }
  const { decision, firstConfigVisitTradeoff, candidates } = report;
  if (typeof firstConfigVisitTradeoff !== "string" || firstConfigVisitTradeoff.trim() === "") {
    throw new Error("Report needs a first-Config-visit tradeoff");
  }
  if (!Array.isArray(candidates)) throw new Error("Expected a candidate list");
  const { a, b } = comparison.attribution;
  const unsupported = candidates.findIndex(
    (candidate) => ![a, b].every((run) => run.candidates.some((item) => isDeepStrictEqual(item, candidate))),
  );
  if (unsupported >= 0) throw new Error(`Candidate is not attributable in both inventories: ${JSON.stringify(candidates[unsupported])}`);
  if (decision === "experiment") {
    if (!comparison.candidatesAgree || candidates.length === 0 || !isDeepStrictEqual(candidates, a.candidates)) {
      throw new Error("An experiment requires the same documented candidates in both builds");
    }
  } else if (decision !== "no change" && decision !== "inconclusive") {
    throw new Error("Decision must be experiment, no change, or inconclusive");
  }
}
