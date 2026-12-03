import { existsSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
  type ConfigProblem,
  type ValidateReport,
  ConceptFileError,
  conceptOfPath,
  locateProblems,
  validateFile,
  validateTree,
} from "@arise/core";
import type { QuestService } from "./quest-service.js";
import { isPacksKeyProblem, packsConfigProblems } from "../packs/config-check.js";
import { HttpError, layersFor, targetOf } from "./registry-store.js";
import { loadConfigFile, loadRepoConfig } from "../infra/config-files.js";

export interface ValidateBody {
  path?: string;
  scope?: string;
  repo?: string;
}

function merge(reports: ValidateReport[]): ValidateReport {
  const problems = reports.flatMap((r) => r.problems);
  return {
    ok: problems.length === 0,
    files: reports.reduce((n, r) => n + r.files, 0),
    problems,
  };
}

export function rootOf(path: string, isFile: boolean): string {
  if (!isFile) return path;
  const concept = conceptOfPath(path);
  if (concept === "config") return dirname(path);
  if (concept === "skills") return dirname(dirname(dirname(path)));
  return dirname(dirname(path));
}

function semantic(engine: QuestService, root: string, only: string | undefined): ConfigProblem[] {
  const repo = [...engine.config.repos.values()].find((rt) => join(rt.path, ".arise") === root);
  const layers = layersFor(engine, repo);
  const extra = layers.some((layer) => layer.dir === root) ? [] : [{ dir: root, source: "user" as const }];
  let located: ConfigProblem[];
  try {
    const config =
      repo === undefined ? loadConfigFile(join(root, "config.yaml")).config : loadRepoConfig(repo.path, engine.home ?? undefined).config;
    const resolved = engine.config.resolveFor(repo?.path ?? null, repo?.set ?? engine.config.baseSet, config, { extraLayers: extra });
    located = [...resolved.diagnostics, ...locateProblems(resolved.semantic, resolved.registries)];
  } catch (error) {
    if (!(error instanceof ConceptFileError)) throw error;
    located = [...error.problems];
  }
  return located
    .filter((p) => p.file === "" || p.file.startsWith(root))
    .filter((p) => only === undefined || p.file === only || p.file === "");
}

function targets(engine: QuestService, body: ValidateBody): string[] {
  if (body.path !== undefined && body.path !== "") {
    const path = isAbsolute(body.path) ? body.path : resolve(engine.home ?? process.cwd(), body.path);
    if (!existsSync(path)) throw new HttpError(404, `no such file or directory: ${path}`);
    return [path];
  }
  if (body.scope !== undefined || body.repo !== undefined) return [targetOf(engine, body.scope, body.repo).dir];
  const repos = [...engine.config.repos.values()].map((rt) => join(rt.path, ".arise"));
  return [...(engine.home === null ? [] : [engine.home]), ...repos].filter((dir) => existsSync(dir));
}

export function validateRequest(engine: QuestService, body: ValidateBody): ValidateReport {
  const reports = targets(engine, body).map((path) => {
    const isFile = statSync(path).isFile();
    const raw = isFile ? validateFile(path) : validateTree(path);
    const configFile = isFile ? path : join(path, "config.yaml");
    const known = raw.problems.filter((problem) => !isPacksKeyProblem(problem));
    const own = /(?:^|[\\/])config\.ya?ml$/.test(configFile) ? packsConfigProblems(configFile) : [];
    const structural = { ...raw, problems: [...known, ...own], ok: known.length + own.length === 0 };
    if (!structural.ok) return structural;
    const problems = [...structural.problems, ...semantic(engine, rootOf(path, isFile), isFile ? path : undefined)];
    return { ...structural, problems, ok: problems.length === 0 };
  });
  return merge(reports);
}
