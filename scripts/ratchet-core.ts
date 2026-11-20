import type { Violation } from "./fitness.js";

export const phases = ["P0", "P1", "Q", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10", "P11"];

export type ZeroAt = string | Record<string, string>;

export interface MetricDef {
  id: string;
  description: string;
  zeroAt: ZeroAt;
}

export interface BaselineMetric {
  description: string;
  zeroAt: ZeroAt;
  counts: Record<string, number>;
}

export interface Baseline {
  metrics: Record<string, BaselineMetric>;
}

export interface Finding {
  kind: "increase" | "must-be-zero" | "decrease" | "unknown";
  metric: string;
  pkg: string;
  message: string;
}

export function zeroPhase(zeroAt: ZeroAt, pkg: string): string | undefined {
  if (typeof zeroAt === "string") return zeroAt;
  return zeroAt[pkg] ?? zeroAt["*"];
}

export function describeZeroAt(zeroAt: ZeroAt): string {
  if (typeof zeroAt === "string") return zeroAt;
  return Object.entries(zeroAt)
    .map(([pkg, phase]) => (pkg === "*" ? phase : `${pkg} ${phase}`))
    .join(", ");
}

export function zeroRequired(phase: string, zeroAt: ZeroAt, pkg: string): boolean {
  const target = zeroPhase(zeroAt, pkg);
  if (target === undefined) return false;
  const now = phases.indexOf(phase);
  const due = phases.indexOf(target);
  return now >= 0 && due >= 0 && now >= due;
}

export function countsOf(violations: Violation[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const v of violations) counts[v.pkg] = (counts[v.pkg] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

export function describeCounts(counts: Record<string, number>): string {
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return entries.length === 0 ? "none" : entries.map(([pkg, n]) => `${pkg} ${String(n)}`).join(", ");
}

function packagesOf(base: Record<string, number>, now: Record<string, number>): string[] {
  return [...new Set([...Object.keys(base), ...Object.keys(now)])].sort();
}

export function compare(defs: MetricDef[], baseline: Baseline, measured: Record<string, Violation[]>, phase: string): Finding[] {
  const out: Finding[] = [];
  for (const def of defs) {
    const entry = baseline.metrics[def.id];
    if (entry === undefined) {
      out.push({ kind: "unknown", metric: def.id, pkg: "*", message: "missing from quality-baseline.json; run `bun run quality:update`" });
      continue;
    }
    const now = countsOf(measured[def.id] ?? []);
    for (const pkg of packagesOf(entry.counts, now)) {
      const before = entry.counts[pkg] ?? 0;
      const after = now[pkg] ?? 0;
      const due = zeroRequired(phase, entry.zeroAt, pkg);
      if (after > before) {
        out.push({ kind: "increase", metric: def.id, pkg, message: `${String(before)} -> ${String(after)}` });
      } else if (due && (after > 0 || before > 0)) {
        out.push({
          kind: "must-be-zero",
          metric: def.id,
          pkg,
          message: `must be 0 since ${zeroPhase(entry.zeroAt, pkg) ?? ""}, found ${String(after)}, baseline ${String(before)}`,
        });
      } else if (after < before) {
        out.push({ kind: "decrease", metric: def.id, pkg, message: `${String(before)} -> ${String(after)}` });
      }
    }
  }
  return out;
}

export function buildBaseline(defs: MetricDef[], measured: Record<string, Violation[]>): Baseline {
  const metrics: Record<string, BaselineMetric> = {};
  for (const def of defs) {
    metrics[def.id] = { description: def.description, zeroAt: def.zeroAt, counts: countsOf(measured[def.id] ?? []) };
  }
  return { metrics };
}
