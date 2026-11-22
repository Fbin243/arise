import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { parse } from "yaml";
import { checkEntry } from "./check.js";
import { normalizeEntry } from "./normalize.js";
import { Unsupported } from "./normalize-support.js";
import type { RegistryKind, RegistryValues } from "./schemas/kinds.js";
import { type ConfigProblem, type YamlSource, formatProblem, parseSource, problemAt } from "./yaml-source.js";

export type Source = "builtin" | "user" | "project";

export interface Layer {
  dir: string;
  source: Source;
  version?: 1 | 2;
}

export interface Entry<T> {
  id: string;
  source: Source;
  path: string;
  enabled: boolean;
  value: T;
}

export type Registry<T> = Map<string, Entry<T>>;

export type Registries = { [K in RegistryKind]: Registry<RegistryValues[K]> };

interface Notes {
  problems: string[];
  diagnostics: ConfigProblem[];
  deprecations: string[];
}

interface RawEntry {
  id: string;
  source: Source;
  path: string;
  raw: Record<string, unknown>;
  at: YamlSource;
  version: 1 | 2;
}

export class RegistryError extends Error {
  constructor(
    readonly problems: string[],
    readonly diagnostics: ConfigProblem[] = [],
  ) {
    super(
      `registry invalid:\n${(diagnostics.length === problems.length ? diagnostics.map(formatProblem) : problems).map((p) => `- ${p}`).join("\n")}`,
    );
  }
}

export const DEFAULTS_DIR = join(import.meta.dir, "../../../../defaults");

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function listDir(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

export function parseFrontmatter(text: string): { meta: Record<string, unknown>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: unknown = parse(m[1] ?? "");
  return { meta: isRecord(meta) ? meta : {}, body: (m[2] ?? "").trim() };
}

export function layerVersion(layer: Layer): 1 | 2 {
  if (layer.version !== undefined) return layer.version;
  for (const [file, key] of [
    ["config.yaml", "configVersion"],
    ["arise-pack.yaml", "arise"],
  ] as const) {
    const path = join(layer.dir, file);
    if (!existsSync(path)) continue;
    try {
      const doc: unknown = parse(readFileSync(path, "utf8"));
      if (isRecord(doc) && doc[key] === 2) return 2;
    } catch {
      return layer.source === "builtin" ? 2 : 1;
    }
  }
  return layer.source === "builtin" ? 2 : 1;
}

interface FileRead {
  source: YamlSource;
  value: Record<string, unknown> | undefined;
  problems: ConfigProblem[];
}

interface RawFile {
  id: string;
  path: string;
  deprecated: string | undefined;
  read: () => FileRead;
}

function mappingOf(source: YamlSource, problems: ConfigProblem[]): Record<string, unknown> | undefined {
  if (problems.length > 0) return undefined;
  const v = source.value;
  if (v === null || v === undefined) return {};
  if (isRecord(v)) return v;
  problems.push(problemAt(source, [], "expected a mapping"));
  return undefined;
}

function readYaml(path: string, extra?: (value: Record<string, unknown>) => Record<string, unknown>): FileRead {
  const { source, problems } = parseSource(path, readFileSync(path, "utf8"));
  const value = mappingOf(source, problems);
  return { source, value: value === undefined || extra === undefined ? value : extra(value), problems };
}

function readSkill(path: string): FileRead {
  const text = readFileSync(path, "utf8");
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  const { source, problems } = parseSource(path, m?.[1] ?? "", 1);
  const meta = mappingOf(source, problems);
  return { source, value: meta === undefined ? undefined : { ...meta, body: (m?.[2] ?? text).trim() }, problems };
}

function skillFiles(root: string): RawFile[] {
  return listDir(root)
    .filter((d) => statSync(join(root, d)).isDirectory() && existsSync(join(root, d, "SKILL.md")))
    .map((d) => {
      const path = join(root, d, "SKILL.md");
      return { id: d, path, deprecated: undefined, read: () => readSkill(path) };
    });
}

function yamlFiles(kind: RegistryKind, root: string, deprecated: string | undefined): RawFile[] {
  return listDir(root)
    .filter((f) => [".yaml", ".yml"].includes(extname(f)))
    .map((f) => {
      const id = basename(f, extname(f));
      const path = join(root, f);
      const md = join(root, `${id}.md`);
      const withPrompt = (value: Record<string, unknown>): Record<string, unknown> =>
        kind === "agents" && existsSync(md) ? { ...value, system: readFileSync(md, "utf8").trim() } : value;
      return { id, path, deprecated, read: () => readYaml(path, withPrompt) };
    });
}

function rawFiles(kind: RegistryKind, layer: Layer): RawFile[] {
  const root = join(layer.dir, kind);
  if (kind === "skills") return skillFiles(root);
  const own = yamlFiles(kind, root, undefined);
  if (kind === "channels") return [...yamlFiles(kind, join(layer.dir, "notifiers"), "notifiers/ is deprecated, use channels/"), ...own];
  if (kind !== "agents") return own;
  return [...yamlFiles(kind, join(layer.dir, "bots"), "the bots/ directory is deprecated, move the file to agents/"), ...own];
}

export function report(notes: Notes, problem: ConfigProblem): void {
  notes.diagnostics.push(problem);
  notes.problems.push(formatProblem(problem));
}

function normalized(
  kind: RegistryKind,
  f: RawFile,
  read: { source: YamlSource; value: Record<string, unknown> },
  notes: Notes,
): Record<string, unknown> | undefined {
  try {
    const { raw, notes: found } = normalizeEntry(kind, read.value);
    if (f.deprecated !== undefined) notes.deprecations.push(`${f.path}: ${f.deprecated}`);
    for (const note of found) notes.deprecations.push(`${f.path}: ${note}`);
    return raw;
  } catch (e) {
    if (e instanceof Unsupported) report(notes, problemAt(read.source, e.path, e.message));
    else notes.problems.push(`${f.path}: ${(e as Error).message}`);
    return undefined;
  }
}

function entryOf(kind: RegistryKind, layer: Layer, f: RawFile, notes: Notes): RawEntry | undefined {
  const version = layerVersion(layer);
  let read: FileRead;
  try {
    read = f.read();
  } catch (e) {
    notes.problems.push(`${f.path}: ${(e as Error).message}`);
    return undefined;
  }
  for (const problem of read.problems) report(notes, problem);
  if (read.value === undefined) return undefined;
  if (version === 2 && f.deprecated !== undefined) notes.deprecations.push(`${f.path}: ${f.deprecated}`);
  const raw = version === 2 ? read.value : normalized(kind, f, { source: read.source, value: read.value }, notes);
  if (raw === undefined) return undefined;
  const own = raw["id"];
  if (version === 2 && own !== undefined && own !== f.id) {
    report(notes, problemAt(read.source, ["id"], `id "${String(own)}" must match the file name "${f.id}"`));
    return undefined;
  }
  const id = typeof own === "string" ? own : f.id;
  return { id, source: layer.source, path: f.path, raw: { ...raw, id }, at: read.source, version };
}

function collect(kind: RegistryKind, layers: Layer[], notes: Notes): Map<string, RawEntry> {
  const out = new Map<string, RawEntry>();
  for (const layer of layers) {
    for (const f of rawFiles(kind, layer)) {
      const entry = entryOf(kind, layer, f, notes);
      if (entry === undefined) continue;
      const prev = out.get(entry.id);
      out.set(entry.id, { ...entry, raw: { ...(prev?.raw ?? {}), ...entry.raw, id: entry.id } });
    }
  }
  return out;
}

function build<K extends RegistryKind>(kind: K, layers: Layer[], notes: Notes): Registry<RegistryValues[K]> {
  const reg: Registry<RegistryValues[K]> = new Map();
  for (const r of collect(kind, layers, notes).values()) {
    const checked = checkEntry(kind, r.raw, r.id, { source: r.at, mode: r.version === 2 ? "strict" : "legacy" });
    if (!checked.ok) {
      for (const problem of checked.problems) report(notes, problem);
      continue;
    }
    for (const note of checked.notes) notes.deprecations.push(`${r.path}: ${note}`);
    reg.set(r.id, { id: r.id, source: r.source, path: r.path, enabled: checked.value.enabled, value: checked.value });
  }
  return reg;
}

export interface Loaded {
  registries: Registries;
  problems: string[];
  diagnostics: ConfigProblem[];
  deprecations: string[];
}

export function loadRegistriesUnchecked(layers: Layer[]): Loaded {
  const notes: Notes = { problems: [], diagnostics: [], deprecations: [] };
  const registries: Registries = {
    agents: build("agents", layers, notes),
    skills: build("skills", layers, notes),
    tools: build("tools", layers, notes),
    mcps: build("mcps", layers, notes),
    pipelines: build("pipelines", layers, notes),
    cron: build("cron", layers, notes),
    webhooks: build("webhooks", layers, notes),
    notifiers: build("notifiers", layers, notes),
    channels: build("channels", layers, notes),
    runtimes: build("runtimes", layers, notes),
    triggers: build("triggers", layers, notes),
    watchers: build("watchers", layers, notes),
  };
  return { registries, ...notes };
}

export function standardLayers(
  home: string | null,
  projectDir: string | null,
  defaultsDir = DEFAULTS_DIR,
  integrationLayers: Layer[] = [],
): Layer[] {
  const layers: Layer[] = [{ dir: defaultsDir, source: "builtin" }, ...integrationLayers];
  if (home !== null) layers.push({ dir: home, source: "user" });
  if (projectDir !== null) layers.push({ dir: join(projectDir, ".arise"), source: "project" });
  return layers;
}

export function enabledValues<T>(reg: Registry<T>): T[] {
  return [...reg.values()].filter((e) => e.enabled).map((e) => e.value);
}
