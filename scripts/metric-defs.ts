import type { MetricDef } from "./ratchet-core.js";

export const biomeRules: Record<string, string> = {
  "lint/performance/noReExportAll": "no-re-export-all",
  "lint/performance/noBarrelFile": "no-barrel-file",
  "lint/style/noExportedImports": "no-exported-imports",
  "lint/suspicious/useAwait": "use-await",
  "lint/style/noProcessEnv": "no-process-env",
  "lint/complexity/useMaxParams": "max-params-4",
  "lint/complexity/noExcessiveLinesPerFunction": "function-lines-80",
  "lint/complexity/noExcessiveCognitiveComplexity": "cognitive-complexity-15",
};

export const tscMetric = "index-signature-access";

export const metricDefs: MetricDef[] = [
  { id: "as-never", description: "`as never` casts", zeroAt: "P1" },
  { id: "db-prepare-outside-store", description: "db.prepare outside packages/core/src/store", zeroAt: "P1" },
  { id: "as-unknown-as", description: "`as unknown as` casts", zeroAt: "P3" },
  { id: "git-symbols-core", description: "git symbols in core", zeroAt: "P4" },
  { id: "git-symbols-sdk", description: "git symbols in sdk", zeroAt: "P4" },
  { id: "catch-undefined", description: "`.catch(() => undefined)`", zeroAt: "P5" },
  { id: "file-lines", description: "non-blank lines per file above 250 (core, server)", zeroAt: { core: "P4", server: "P8" } },
  { id: "missing-test", description: "core and sdk sources without a sibling test", zeroAt: "P4" },
  { id: "no-re-export-all", description: "biome performance/noReExportAll", zeroAt: "P3" },
  { id: "no-barrel-file", description: "biome performance/noBarrelFile", zeroAt: "P3" },
  { id: "no-exported-imports", description: "biome style/noExportedImports", zeroAt: "P3" },
  { id: "use-await", description: "biome suspicious/useAwait", zeroAt: "P5" },
  { id: "no-process-env", description: "biome style/noProcessEnv", zeroAt: "P8" },
  { id: "max-params-4", description: "biome complexity/useMaxParams (4)", zeroAt: { core: "P3", sdk: "P3", "*": "P8" } },
  { id: "function-lines-80", description: "biome complexity/noExcessiveLinesPerFunction (80)", zeroAt: "P8" },
  { id: "cognitive-complexity-15", description: "biome complexity/noExcessiveCognitiveComplexity (15)", zeroAt: "P8" },
  { id: tscMetric, description: "tsc noPropertyAccessFromIndexSignature (TS4111)", zeroAt: { core: "P3", sdk: "P3", "*": "P8" } },
];
