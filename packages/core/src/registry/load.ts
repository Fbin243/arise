import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { parse } from "yaml";
import { checkEntry } from "./check.js";
import { filterRegistryArtifacts, isRegistryYaml, unsupportedDirectories } from "./directories.js";
import type { RegistryKind, RegistryValues } from "./schemas/kinds.js";
import { type ConfigProblem, type YamlSource, formatProblem, parseSource, problemAt } from "./yaml-source.js";

export type Source = "builtin" | "user" | "project";

export interface Layer {
  dir: string;
  source: Source;
  homeRegistry?: true;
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
}

interface RawEntry {
  id: string;
  source: Source;
  path: string;
  raw: Record<string, unknown>;
  at: YamlSource;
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

interface FileRead {
  source: YamlSource;
  value: Record<string, unknown> | undefined;
  problems: ConfigProblem[];
}

interface RawFile {
  id: string;
  path: string;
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
      return { id: d, path, read: () => readSkill(path) };
    });
}

function yamlFiles(kind: RegistryKind, root: string, filterArtifacts: boolean): RawFile[] {
  return listDir(root)
    .filter((f) => (filterArtifacts ? isRegistryYaml(f) : [".yaml", ".yml"].includes(extname(f))))
    .map((f) => {
      const id = basename(f, extname(f));
      const path = join(root, f);
      const md = join(root, `${id}.md`);
      const withPrompt = (value: Record<string, unknown>): Record<string, unknown> =>
        kind === "agents" && existsSync(md) ? { ...value, system: readFileSync(md, "utf8").trim() } : value;
      return { id, path, read: () => readYaml(path, withPrompt) };
    });
}

function rawFiles(kind: RegistryKind, layer: Layer): RawFile[] {
  const root = join(layer.dir, kind);
  if (kind === "skills") return skillFiles(root);
  return yamlFiles(kind, root, filterRegistryArtifacts(layer, kind));
}

export function report(notes: Notes, problem: ConfigProblem): void {
  notes.diagnostics.push(problem);
  notes.problems.push(formatProblem(problem));
}

function entryOf(layer: Layer, f: RawFile, notes: Notes): RawEntry | undefined {
  let read: FileRead;
  try {
    read = f.read();
  } catch (e) {
    notes.problems.push(`${f.path}: ${(e as Error).message}`);
    return undefined;
  }
  for (const problem of read.problems) report(notes, problem);
  if (read.value === undefined) return undefined;
  const raw = read.value;
  const own = raw["id"];
  if (own !== undefined && own !== f.id) {
    report(notes, problemAt(read.source, ["id"], `id "${String(own)}" must match the file name "${f.id}"`));
    return undefined;
  }
  const id = typeof own === "string" ? own : f.id;
  return { id, source: layer.source, path: f.path, raw: { ...raw, id }, at: read.source };
}

function collect(kind: RegistryKind, layers: Layer[], notes: Notes): Map<string, RawEntry> {
  const out = new Map<string, RawEntry>();
  for (const layer of layers) {
    for (const f of rawFiles(kind, layer)) {
      const entry = entryOf(layer, f, notes);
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
    const checked = checkEntry(kind, r.raw, r.id, { source: r.at });
    if (!checked.ok) {
      for (const problem of checked.problems) report(notes, problem);
      continue;
    }
    reg.set(r.id, { id: r.id, source: r.source, path: r.path, enabled: checked.value.enabled, value: checked.value });
  }
  return reg;
}

export interface Loaded {
  registries: Registries;
  problems: string[];
  diagnostics: ConfigProblem[];
}

export function loadRegistriesUnchecked(layers: Layer[]): Loaded {
  const notes: Notes = { problems: [], diagnostics: [] };
  for (const layer of layers) for (const problem of unsupportedDirectories(layer.dir)) report(notes, problem);
  const registries: Registries = {
    agents: build("agents", layers, notes),
    skills: build("skills", layers, notes),
    tools: build("tools", layers, notes),
    mcps: build("mcps", layers, notes),
    pipelines: build("pipelines", layers, notes),
    cron: build("cron", layers, notes),
    webhooks: build("webhooks", layers, notes),
    channels: build("channels", layers, notes),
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
  if (home !== null) layers.push({ dir: home, source: "user", homeRegistry: true });
  if (projectDir !== null) layers.push({ dir: join(projectDir, ".arise"), source: "project" });
  return layers;
}

export function enabledValues<T>(reg: Registry<T>): T[] {
  return [...reg.values()].filter((e) => e.enabled).map((e) => e.value);
}
