import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { parse } from "yaml";
import { EXPORT_KINDS, type ExportKind } from "./manifest.js";

export type EntryNames = Record<ExportKind, string[]>;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function namesIn(root: string, kind: ExportKind): string[] {
  if (!existsSync(root) || !statSync(root).isDirectory()) return [];
  const names = readdirSync(root).sort();
  if (kind === "skills") return names.filter((name) => existsSync(join(root, name, "SKILL.md")));
  return names.filter((name) => [".yaml", ".yml"].includes(extname(name))).map((name) => name.slice(0, name.length - extname(name).length));
}

export function entryNames(dir: string): EntryNames {
  return Object.fromEntries(EXPORT_KINDS.map((kind) => [kind, namesIn(join(dir, kind), kind)])) as EntryNames;
}

function readYaml(file: string): unknown {
  try {
    return parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

export interface YamlDoc {
  kind: ExportKind;
  name: string;
  path: string;
  value: Record<string, unknown>;
}

export function yamlDocs(dir: string): YamlDoc[] {
  const names = entryNames(dir);
  const docs: YamlDoc[] = [];
  for (const kind of EXPORT_KINDS) {
    if (kind === "skills") continue;
    for (const name of names[kind]) {
      const path = [`${kind}/${name}.yaml`, `${kind}/${name}.yml`].find((candidate) => existsSync(join(dir, candidate)));
      if (path === undefined) continue;
      const value = readYaml(join(dir, path));
      if (isRecord(value)) docs.push({ kind, name, path, value });
    }
  }
  return docs;
}

export function walkStrings(value: unknown, visit: (key: string | undefined, text: string) => void, key?: string): void {
  if (typeof value === "string") {
    visit(key, value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) walkStrings(item, visit, key);
    return;
  }
  if (isRecord(value)) for (const [k, item] of Object.entries(value)) walkStrings(item, visit, k);
}
