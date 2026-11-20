import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { parse } from "yaml";
import { normalizeEntry } from "./normalize.js";
import type { RegistryKind, RegistryValues } from "./schemas.js";
import { SCHEMAS } from "./schemas.js";

export type Source = "builtin" | "user" | "project";

export interface Layer {
  dir: string;
  source: Source;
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
  deprecations: string[];
}

interface RawEntry {
  id: string;
  source: Source;
  path: string;
  raw: Record<string, unknown>;
}

export class RegistryError extends Error {
  constructor(readonly problems: string[]) {
    super(`registry invalid:\n${problems.map((p) => `- ${p}`).join("\n")}`);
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

function readYaml(path: string): Record<string, unknown> {
  const v: unknown = parse(readFileSync(path, "utf8"));
  if (v === null || v === undefined) return {};
  if (!isRecord(v)) throw new Error("expected a mapping");
  return v;
}

interface RawFile {
  id: string;
  path: string;
  deprecated: string | undefined;
  read: () => Record<string, unknown>;
}

function skillFiles(root: string): RawFile[] {
  return listDir(root)
    .filter((d) => statSync(join(root, d)).isDirectory() && existsSync(join(root, d, "SKILL.md")))
    .map((d) => {
      const path = join(root, d, "SKILL.md");
      return {
        id: d,
        path,
        deprecated: undefined,
        read: () => {
          const { meta, body } = parseFrontmatter(readFileSync(path, "utf8"));
          return { ...meta, body };
        },
      };
    });
}

function yamlFiles(kind: RegistryKind, root: string, deprecated: string | undefined): RawFile[] {
  return listDir(root)
    .filter((f) => [".yaml", ".yml"].includes(extname(f)))
    .map((f) => {
      const id = basename(f, extname(f));
      const path = join(root, f);
      return {
        id,
        path,
        deprecated,
        read: () => {
          const raw = readYaml(path);
          const md = join(root, `${id}.md`);
          return kind === "agents" && existsSync(md) ? { ...raw, system: readFileSync(md, "utf8").trim() } : raw;
        },
      };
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

function removedWatchers(layer: Layer): string[] {
  return yamlFiles("cron", join(layer.dir, "watchers"), undefined).map(
    (f) =>
      `${f.path}: the watchers/ directory is no longer loaded; define it as a cron job with then: { uses: script } (see docs/scripts.md)`,
  );
}

function collect(kind: RegistryKind, layers: Layer[], notes: Notes): Map<string, RawEntry> {
  const out = new Map<string, RawEntry>();
  for (const layer of layers) {
    if (kind === "cron") notes.problems.push(...removedWatchers(layer));
    for (const f of rawFiles(kind, layer)) {
      try {
        const { raw, notes: found } = normalizeEntry(kind, f.read());
        const id = typeof raw["id"] === "string" ? raw["id"] : f.id;
        const prev = out.get(id);
        if (f.deprecated !== undefined) notes.deprecations.push(`${f.path}: ${f.deprecated}`);
        for (const note of found) notes.deprecations.push(`${f.path}: ${note}`);
        out.set(id, { id, source: layer.source, path: f.path, raw: { ...(prev?.raw ?? {}), ...raw, id } });
      } catch (e) {
        notes.problems.push(`${f.path}: ${(e as Error).message}`);
      }
    }
  }
  return out;
}

function build<K extends RegistryKind>(kind: K, layers: Layer[], notes: Notes): Registry<RegistryValues[K]> {
  const reg: Registry<RegistryValues[K]> = new Map();
  for (const r of collect(kind, layers, notes).values()) {
    const res = SCHEMAS[kind].safeParse(r.raw);
    if (!res.success) {
      notes.problems.push(`${r.path}: ${res.error.issues.map((i) => `${i.path.join(".") || "(root)"} ${i.message}`).join("; ")}`);
      continue;
    }
    const value = res.data as RegistryValues[K];
    reg.set(r.id, { id: r.id, source: r.source, path: r.path, enabled: value.enabled, value });
  }
  return reg;
}

export interface Loaded {
  registries: Registries;
  problems: string[];
  deprecations: string[];
}

export function loadRegistriesUnchecked(layers: Layer[]): Loaded {
  const notes: Notes = { problems: [], deprecations: [] };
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
