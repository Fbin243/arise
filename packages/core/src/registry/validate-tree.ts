import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { type Checked, checkDoc } from "./check.js";
import { parseFrontmatter } from "./load.js";
import { type Concept, CONCEPT_SCHEMAS, CONCEPTS } from "./schemas/kinds.js";
import { type ConfigProblem, parseSource, problemAt, type YamlSource } from "./yaml-source.js";
import { ConfigSchema } from "./schemas/config.js";
import { directoryProblem, unsupportedDirectories } from "./directories.js";

export interface ValidateReport {
  ok: boolean;
  files: number;
  problems: ConfigProblem[];
}

const SKIP = new Set(["scripts", "schemas", "node_modules", "workspaces"]);

export function conceptOfPath(path: string): Concept | undefined {
  if (basename(path) === "config.yaml") return "config";
  const parent = basename(dirname(path));
  if (basename(path) === "SKILL.md") return "skills";
  return (CONCEPTS as readonly string[]).includes(parent) ? (parent as Concept) : undefined;
}

function checkAny(concept: Concept, raw: unknown, at: { source: YamlSource }): Checked<unknown> {
  return checkDoc(CONCEPT_SCHEMAS[concept], raw, at);
}

function validateConfig(source: YamlSource, report: ValidateReport): void {
  const raw = source.value;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    if (raw !== null && raw !== undefined) report.problems.push(problemAt(source, [], "expected a mapping"));
    return;
  }
  const checked = checkDoc(ConfigSchema, raw, { source });
  if (!checked.ok) report.problems.push(...checked.problems);
}

function mappingOf(source: YamlSource, skill: boolean, text: string): Record<string, unknown> | undefined {
  const value = source.value ?? {};
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  return skill ? { ...parseFrontmatter(text).meta, body: parseFrontmatter(text).body } : { ...value };
}

function validateOne(concept: Concept, path: string, report: ValidateReport): void {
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
  const doc = mappingOf(source, skill, text);
  if (doc === undefined) {
    report.problems.push(problemAt(source, [], "expected a mapping"));
    return;
  }
  const id = skill ? basename(dirname(path)) : basename(path, extname(path));
  if (typeof doc["id"] === "string" && doc["id"] !== id) {
    report.problems.push(problemAt(source, ["id"], `id "${doc["id"]}" must match the file name "${id}"`));
    return;
  }
  const checked = checkAny(concept, doc, { source });
  if (!checked.ok) report.problems.push(...checked.problems);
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
  const report: ValidateReport = { ok: true, files: 0, problems: [] };
  const config = join(root, "config.yaml");
  if (existsSync(config)) validateOne("config", config, report);
  report.problems.push(...unsupportedDirectories(root));
  for (const dirName of CONCEPTS.filter((c) => c !== "config")) {
    if (SKIP.has(dirName)) continue;
    for (const file of filesOf(root, dirName)) validateOne(dirName, file, report);
  }
  report.ok = report.problems.length === 0;
  return report;
}

export function validateFile(path: string): ValidateReport {
  const report: ValidateReport = { ok: true, files: 0, problems: [] };
  const concept = conceptOfPath(path);
  if (concept === undefined) {
    const unsupported = directoryProblem(dirname(path));
    report.problems.push(
      unsupported === undefined
        ? {
            file: path,
            line: 1,
            col: 1,
            path: "",
            message: "cannot tell which kind of file this is; put it in agents/, pipelines/, … or name it config.yaml",
          }
        : { ...unsupported, file: path },
    );
  } else {
    validateOne(concept, path, report);
  }
  report.ok = report.problems.length === 0;
  return report;
}
