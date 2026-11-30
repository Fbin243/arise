import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { satisfies } from "semver";
import { type EntryNames, type YamlDoc, entryNames, isRecord, walkStrings, yamlDocs } from "./entries.js";
import { EXPORT_KINDS, type Manifest, readManifest } from "./manifest.js";
import { type TreeFile, listTree } from "./tree.js";
import { type IntegrationStates, integrationIssues } from "./integration-check.js";

export const UNSANDBOXED =
  "Pack scripts and commands run as processes with your own user permissions. arise does not sandbox them; the permissions below are what the pack declares, not a limit that arise enforces.";

const INTERPRETERS: Record<string, string> = { ".py": "python3", ".sh": "bash", ".js": "bun", ".ts": "bun", ".mjs": "bun", ".rb": "ruby" };
const PATH_KEYS = new Set(["run", "parser", "filter", "send", "receive"]);
const COMMAND_KEYS = new Set(["command"]);
const SECRET_KEYS = /(secret|token|password|passwd|api[_-]?key|private[_-]?key|credential)s?$/i;
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;
const TEXT_LIMIT = 1_000_000;

const SECRET_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "private key block", pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/ },
  { label: "AWS access key id", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { label: "GitHub token", pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/ },
  { label: "Slack token", pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { label: "API key", pattern: /\bsk-[A-Za-z0-9_-]{24,}\b/ },
  { label: "Google API key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { label: "bearer credential", pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{24,}=*/ },
];

export interface ScriptInfo {
  path: string;
  executable: boolean;
  size: number;
  interpreter: string | null;
  referencedBy: string[];
}

export interface CommandInfo {
  file: string;
  command: string;
}

export interface TrustReport {
  id: string;
  version: string;
  description: string;
  arise: string;
  compatible: boolean;
  scripts: ScriptInfo[];
  commands: CommandInfo[];
  permissions: Manifest["permissions"];
  secrets: string[];
  env: string[];
  bins: Array<{ name: string; found: boolean }>;
  requires: Record<string, string>;
  integrations: string[];
  conflicts: Record<string, string>;
  provides: EntryNames;
  problems: string[];
  warnings: string[];
  unsandboxed: string;
}

export interface InspectContext {
  apiVersion: number;
  which: (bin: string) => string | null;
  integrations?: () => IntegrationStates;
}

function interpreterOf(file: TreeFile, dir: string): string | null {
  const byExt = INTERPRETERS[extname(file.path).toLowerCase()];
  if (byExt !== undefined) return byExt;
  if (file.size > TEXT_LIMIT) return null;
  const first = readFileSync(join(dir, file.path), "utf8").split("\n", 1)[0] ?? "";
  const shebang = /^#!\s*(?:\/usr\/bin\/env\s+)?(\S+)/.exec(first);
  return shebang?.[1]?.split("/").pop() ?? null;
}

function isLiteralSecret(value: string): boolean {
  if (value.length === 0 || ENV_NAME.test(value)) return false;
  return !/^\$\{|^\{\{|^\$[A-Za-z_]/.test(value);
}

function textFindings(dir: string, file: TreeFile): string[] {
  if (file.size > TEXT_LIMIT) return [];
  const text = readFileSync(join(dir, file.path), "utf8");
  if (text.includes("\0")) return [];
  return text
    .split("\n")
    .flatMap((line, index) =>
      SECRET_PATTERNS.filter(({ pattern }) => pattern.test(line)).map(
        ({ label }) => `${file.path}:${String(index + 1)}: looks like an embedded ${label}`,
      ),
    );
}

function docFindings(doc: YamlDoc): string[] {
  const out: string[] = [];
  walkStrings(doc.value, (key, text) => {
    if (key !== undefined && SECRET_KEYS.test(key) && isLiteralSecret(text)) {
      out.push(`${doc.path}: ${key} holds a literal value; a pack may only name an environment variable`);
    }
  });
  return out;
}

export function embeddedSecrets(dir: string, files: readonly TreeFile[], docs: readonly YamlDoc[]): string[] {
  return [...new Set([...files.flatMap((file) => textFindings(dir, file)), ...docs.flatMap(docFindings)])];
}

interface ScriptRefs {
  paths: Map<string, string[]>;
  commands: CommandInfo[];
}

function noteString(refs: ScriptRefs, doc: YamlDoc, key: string, text: string): void {
  if (key === "shell") refs.commands.push({ file: doc.path, command: text });
  const add = (path: string): void => {
    refs.paths.set(path, [...(refs.paths.get(path) ?? []), doc.path]);
  };
  if (PATH_KEYS.has(key) && !/\s/.test(text)) add(text.replace(/^\.\//, ""));
  if (!COMMAND_KEYS.has(key) || doc.kind !== "mcps") return;
  if (text.includes("/") && !text.startsWith("/")) add(text.replace(/^\.\//, ""));
  else refs.commands.push({ file: doc.path, command: text });
}

function referencedScripts(docs: readonly YamlDoc[]): ScriptRefs {
  const refs: ScriptRefs = { paths: new Map(), commands: [] };
  for (const doc of docs) {
    walkStrings(doc.value, (key, text) => {
      if (key !== undefined) noteString(refs, doc, key, text);
    });
  }
  return refs;
}

function envReferences(env: unknown): string[] {
  if (Array.isArray(env)) return env.filter((item): item is string => typeof item === "string");
  if (!isRecord(env)) return [];
  return Object.values(env).flatMap((value) =>
    typeof value === "string" ? [...value.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1] ?? "") : [],
  );
}

function declaredNames(doc: YamlDoc): string[] {
  const secret = doc.value["secret"];
  return [...envReferences(doc.value["env"]), ...(typeof secret === "string" && ENV_NAME.test(secret) ? [secret] : [])];
}

function undeclared(docs: readonly YamlDoc[], manifest: Manifest): string[] {
  const allowed = new Set([...manifest.permissions.secrets, ...manifest.requires.env]);
  const out: string[] = [];
  for (const doc of docs) {
    for (const name of declaredNames(doc)) {
      if (!allowed.has(name))
        out.push(`${doc.path}: uses ${name} but the manifest declares it in neither permissions.secrets nor requires.env`);
    }
  }
  return out;
}

function exportProblems(manifest: Manifest, names: EntryNames): string[] {
  const out: string[] = [];
  for (const kind of EXPORT_KINDS) {
    for (const exported of manifest.exports[kind]) {
      if (!names[kind].includes(exported)) out.push(`exports.${kind}: ${exported} does not exist in ${kind}/`);
    }
  }
  return out;
}

function scriptsOf(dir: string, files: readonly TreeFile[], refs: Map<string, string[]>): ScriptInfo[] {
  const wanted = files.filter((file) => file.path.startsWith("scripts/") || file.executable || refs.has(file.path));
  return wanted.map((file) => ({
    path: file.path,
    executable: file.executable,
    size: file.size,
    interpreter: interpreterOf(file, dir),
    referencedBy: refs.get(file.path) ?? [],
  }));
}

export interface Inspected {
  manifest: Manifest | undefined;
  report: TrustReport | undefined;
  problems: string[];
}

export function inspectDir(dir: string, context: InspectContext): Inspected {
  const read = readManifest(dir);
  const manifest = read.manifest;
  if (manifest === undefined) return { manifest, report: undefined, problems: read.problems };
  const files = listTree(dir);
  const docs = yamlDocs(dir);
  const names = entryNames(dir);
  const { paths, commands } = referencedScripts(docs);
  const scripts = scriptsOf(dir, files, paths);
  const compatible = satisfies(`${String(context.apiVersion)}.0.0`, manifest.arise);
  const problems = [...exportProblems(manifest, names), ...undeclared(docs, manifest), ...embeddedSecrets(dir, files, docs)];
  const integrations = integrationIssues(manifest.id, manifest.requires.integrations, context.integrations?.());
  problems.push(...integrations.problems);
  if (!compatible) problems.push(`pack requires arise ${manifest.arise} but this daemon implements API ${String(context.apiVersion)}`);
  for (const [path, by] of paths) {
    if (!files.some((file) => file.path === path)) problems.push(`${by.join(", ")}: references ${path} which is not in the pack`);
  }
  const wantedBins = new Set([...manifest.requires.bins, ...scripts.flatMap((s) => (s.interpreter === null ? [] : [s.interpreter]))]);
  const bins = [...wantedBins].sort().map((name) => ({ name, found: context.which(name) !== null }));
  const warnings = bins.filter((bin) => !bin.found).map((bin) => `binary ${bin.name} was not found on PATH`);
  warnings.push(...integrations.warnings);
  if (manifest.permissions.workspace === "write") warnings.push("the pack asks to write to the quest workspace");
  const report: TrustReport = {
    id: manifest.id,
    version: manifest.version,
    description: manifest.description,
    arise: manifest.arise,
    compatible,
    scripts,
    commands,
    permissions: manifest.permissions,
    secrets: manifest.permissions.secrets,
    env: manifest.requires.env,
    bins,
    requires: manifest.requires.packs,
    integrations: manifest.requires.integrations,
    conflicts: manifest.conflicts,
    provides: names,
    problems,
    warnings,
    unsandboxed: UNSANDBOXED,
  };
  return { manifest, report, problems };
}
