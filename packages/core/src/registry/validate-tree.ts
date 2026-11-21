import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { type Checked, type Strictness, checkDoc } from "./check.js";
import { layerVersion, parseFrontmatter } from "./load.js";
import { normalizeConfig, normalizeEntry } from "./normalize.js";
import { Unsupported } from "./normalize-support.js";
import { type Concept, CONCEPT_SCHEMAS, CONCEPTS } from "./schemas/kinds.js";
import { type ConfigProblem, parseSource, problemAt, type YamlSource } from "./yaml-source.js";
import { CONFIG_VERSION, ConfigSchema } from "./schemas/config.js";

export interface ValidateReport {
  ok: boolean;
  files: number;
  problems: ConfigProblem[];
  deprecations: string[];
}

const LEGACY_DIRS: Record<string, Concept> = { bots: "agents", notifiers: "channels" };
const SKIP = new Set(["scripts", "schemas", "node_modules", "workspaces"]);

export function conceptOfPath(path: string): Concept | undefined {
  if (basename(path) === "config.yaml") return "config";
  const parent = basename(dirname(path));
  const legacy = LEGACY_DIRS[parent];
  if (legacy !== undefined) return legacy;
  if (basename(path) === "SKILL.md") return "skills";
  return (CONCEPTS as readonly string[]).includes(parent) ? (parent as Concept) : undefined;
}

function checkAny(concept: Concept, raw: unknown, at: { source: YamlSource; mode: Strictness }): Checked<unknown> {
  return checkDoc(CONCEPT_SCHEMAS[concept], raw, at);
}

function validateConfig(source: YamlSource, report: ValidateReport): void {
  const raw = source.value;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    if (raw !== null && raw !== undefined) report.problems.push(problemAt(source, [], "expected a mapping"));
    return;
  }
  const strict = (raw as Record<string, unknown>)["configVersion"] === CONFIG_VERSION;
  let doc: Record<string, unknown> = { ...raw };
  if (!strict) {
    try {
      const normalized = normalizeConfig(doc);
      doc = normalized.raw;
      report.deprecations.push(...normalized.notes.map((note) => `${source.file}: ${note}`));
    } catch (error) {
      if (error instanceof Unsupported) {
        report.problems.push(problemAt(source, error.path, error.message));
        return;
      }
      throw error;
    }
  }
  const checked = checkDoc(ConfigSchema, doc, { source, mode: strict ? "strict" : "legacy" });
  if (!checked.ok) report.problems.push(...checked.problems);
  else report.deprecations.push(...checked.notes.map((note) => `${source.file}: ${note}`));
}

function mappingOf(source: YamlSource, skill: boolean, text: string): Record<string, unknown> | undefined {
  const value = source.value ?? {};
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  return skill ? { ...parseFrontmatter(text).meta, body: parseFrontmatter(text).body } : { ...value };
}

function legacyDoc(
  concept: Concept,
  doc: Record<string, unknown>,
  at: { source: YamlSource; path: string; report: ValidateReport },
): Record<string, unknown> | undefined {
  try {
    const normalized = normalizeEntry(concept, doc);
    at.report.deprecations.push(...normalized.notes.map((note) => `${at.path}: ${note}`));
    return normalized.raw;
  } catch (error) {
    if (error instanceof Unsupported) {
      at.report.problems.push(problemAt(at.source, error.path, error.message));
      return undefined;
    }
    throw error;
  }
}

function validateOne(concept: Concept, path: string, version: 1 | 2, report: ValidateReport): void {
  report.files++;
  const text = readFileSync(path, "utf8");
  const skill = concept === "skills";
  const body = skill ? (/^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "") : text;
  const { source, problems } = parseSource(path, body, skill ? 1 : 0);
  if (problems.length > 0) {
    report.problems.push(...problems);
    return;
  }
  if (concept === "config") {
    validateConfig(source, report);
    return;
  }
  let doc = mappingOf(source, skill, text);
  if (doc === undefined) {
    report.problems.push(problemAt(source, [], "expected a mapping"));
    return;
  }
  if (version === 1) {
    const next = legacyDoc(concept, doc, { source, path, report });
    if (next === undefined) return;
    doc = next;
  }
  const id = skill ? basename(dirname(path)) : basename(path, extname(path));
  if (version === 2 && typeof doc["id"] === "string" && doc["id"] !== id) {
    report.problems.push(problemAt(source, ["id"], `id "${doc["id"]}" must match the file name "${id}"`));
    return;
  }
  const checked = checkAny(concept, doc, { source, mode: version === 2 ? "strict" : "legacy" });
  if (!checked.ok) report.problems.push(...checked.problems);
  else report.deprecations.push(...checked.notes.map((note) => `${path}: ${note}`));
}

function filesOf(root: string, dirName: string): string[] {
  const dir = join(root, dirName);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const full = join(dir, name);
      if (dirName === "skills") return statSync(full).isDirectory() && existsSync(join(full, "SKILL.md")) ? [join(full, "SKILL.md")] : [];
      return /\.ya?ml$/.test(name) ? [full] : [];
    });
}

export function validateTree(root: string): ValidateReport {
  const report: ValidateReport = { ok: true, files: 0, problems: [], deprecations: [] };
  const version = layerVersion({ dir: root, source: "user" });
  const config = join(root, "config.yaml");
  if (existsSync(config)) validateOne("config", config, version, report);
  for (const dirName of [...CONCEPTS.filter((c) => c !== "config"), ...Object.keys(LEGACY_DIRS)]) {
    if (SKIP.has(dirName)) continue;
    const concept = LEGACY_DIRS[dirName] ?? (dirName as Concept);
    for (const file of filesOf(root, dirName)) validateOne(concept, file, version, report);
  }
  report.ok = report.problems.length === 0;
  return report;
}

export function validateFile(path: string): ValidateReport {
  const report: ValidateReport = { ok: true, files: 0, problems: [], deprecations: [] };
  const concept = conceptOfPath(path);
  if (concept === undefined) {
    report.problems.push({
      file: path,
      line: 1,
      col: 1,
      path: "",
      message: "cannot tell which kind of file this is; put it in agents/, pipelines/, … or name it config.yaml",
    });
  } else {
    let root = dirname(dirname(path));
    if (concept === "config") root = dirname(path);
    else if (concept === "skills") root = dirname(dirname(dirname(path)));
    validateOne(concept, path, layerVersion({ dir: root, source: "user" }), report);
  }
  report.ok = report.problems.length === 0;
  return report;
}
