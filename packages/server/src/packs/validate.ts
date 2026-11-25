import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ActionRegistry,
  ConceptFileError,
  type ConfigProblem,
  type Layer,
  type ModuleSet,
  formatProblem,
  loadRegistriesUnchecked,
  locateProblems,
  validateRegistries,
  validateTree,
} from "@arise/core";
import { type InspectContext, type TrustReport, inspectDir } from "./trust.js";
import { PackError, copyTree } from "./tree.js";

export interface PackValidation {
  ok: boolean;
  files: number;
  problems: string[];
  warnings: string[];
  report: TrustReport | undefined;
}

export interface ValidateOptions {
  set: ModuleSet;
  inspect: InspectContext;
}

function located(problems: readonly ConfigProblem[], from: string, to: string): string[] {
  return problems.map((problem) =>
    formatProblem({ ...problem, file: problem.file.startsWith(from) ? `${to}${problem.file.slice(from.length)}` : problem.file }),
  );
}

function structural(dir: string): { files: number; problems: string[] } {
  const temp = mkdtempSync(join(tmpdir(), "arise-pack-validate-"));
  try {
    copyTree(dir, temp);
    if (existsSync(join(temp, "config.yaml")))
      return { files: 0, problems: ["config.yaml: a pack has no config.yaml; declare settings in arise-pack.yaml under config"] };
    writeFileSync(join(temp, "config.yaml"), "configVersion: 1\n");
    const report = validateTree(temp);
    return { files: Math.max(0, report.files - 1), problems: located(report.problems, temp, dir) };
  } catch (error) {
    if (error instanceof PackError) return { files: 0, problems: [error.message] };
    throw error;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function semantic(dir: string, set: ModuleSet): string[] {
  const layer: Layer = { dir, source: "builtin" };
  const { registries, diagnostics } = loadRegistriesUnchecked([layer]);
  try {
    const kinds = new ActionRegistry(set, [layer]).sets();
    return located(
      [...diagnostics, ...locateProblems(validateRegistries(registries, kinds, { requireModel: false }), registries)],
      dir,
      dir,
    );
  } catch (error) {
    if (error instanceof ConceptFileError) return located(error.problems, dir, dir);
    throw error;
  }
}

export function validatePack(dir: string, options: ValidateOptions): PackValidation {
  let inspection: ReturnType<typeof inspectDir>;
  try {
    inspection = inspectDir(dir, options.inspect);
  } catch (error) {
    if (error instanceof PackError) return { ok: false, files: 0, problems: [error.message], warnings: [], report: undefined };
    throw error;
  }
  const { manifest, report, problems: inspected } = inspection;
  if (manifest === undefined || report === undefined) return { ok: false, files: 0, problems: inspected, warnings: [], report };
  const checked = structural(dir);
  const problems = [...inspected, ...checked.problems];
  const warnings = [...report.warnings];
  if (checked.problems.length === 0) {
    const found = semantic(dir, options.set);
    const external = Object.keys(manifest.requires.packs).length > 0;
    for (const problem of found) {
      if (
        external &&
        /unknown (?:agent|pipeline|skill|mcp|channel|runtime|action|cron|watcher|webhook provider|deliver target)/.test(problem)
      ) {
        warnings.push(`${problem} (may come from a required pack)`);
      } else problems.push(problem);
    }
  }
  if (!existsSync(join(dir, "README.md"))) warnings.push("README.md is missing");
  if (!existsSync(join(dir, "tests"))) warnings.push("tests/ is missing: add scenarios that arise pack test can run");
  return { ok: problems.length === 0, files: checked.files, problems, warnings, report };
}
