import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { parse } from "yaml";
import { REGISTRY_KINDS, type RegistryKind, type RegistryValues, SCHEMAS } from "./schemas.js";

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

function rawFiles(kind: RegistryKind, layer: Layer): { id: string; path: string; read: () => Record<string, unknown> }[] {
  const root = join(layer.dir, kind);
  if (kind === "skills") {
    return listDir(root)
      .filter((d) => statSync(join(root, d)).isDirectory() && existsSync(join(root, d, "SKILL.md")))
      .map((d) => {
        const path = join(root, d, "SKILL.md");
        return {
          id: d,
          path,
          read: () => {
            const { meta, body } = parseFrontmatter(readFileSync(path, "utf8"));
            return { ...meta, body };
          },
        };
      });
  }
  const own = yamlFiles(kind, root, (raw) => raw);
  return kind === "cron" ? [...own, ...yamlFiles(kind, join(layer.dir, "watchers"), legacyWatcher)] : own;
}

function yamlFiles(
  kind: RegistryKind,
  root: string,
  adapt: (raw: Record<string, unknown>) => Record<string, unknown>,
): { id: string; path: string; read: () => Record<string, unknown> }[] {
  return listDir(root)
    .filter((f) => [".yaml", ".yml"].includes(extname(f)))
    .map((f) => {
      const id = basename(f, extname(f));
      const path = join(root, f);
      return {
        id,
        path,
        read: () => {
          const raw = readYaml(path);
          const md = join(root, `${id}.md`);
          if (kind === "bots" && existsSync(md)) return { ...raw, system: readFileSync(md, "utf8").trim() };
          return adapt(raw);
        },
      };
    });
}

function legacyWatcher(raw: Record<string, unknown>): Record<string, unknown> {
  const { run, args, env, timeoutSec, every, background, ...rest } = raw;
  const action = {
    kind: "script",
    run,
    ...(args === undefined ? {} : { args }),
    ...(env === undefined ? {} : { env }),
    timeoutSec: timeoutSec ?? 60,
  };
  return {
    ...rest,
    action,
    schedule: `every ${typeof every === "string" ? every : "1m"}`,
    ttlMin: rest.ttlMin ?? 120,
    ...(background === undefined ? {} : { instances: background }),
  };
}

function normalize(kind: RegistryKind, raw: Record<string, unknown>): Record<string, unknown> {
  if (kind !== "webhooks" || !("deliver_only" in raw)) return raw;
  const { deliver_only: alias, ...rest } = raw;
  return { ...rest, deliverOnly: alias };
}

function collect(kind: RegistryKind, layers: Layer[], problems: string[]): Map<string, RawEntry> {
  const out = new Map<string, RawEntry>();
  for (const layer of layers) {
    for (const f of rawFiles(kind, layer)) {
      try {
        const raw = normalize(kind, f.read());
        const id = typeof raw.id === "string" ? raw.id : f.id;
        const prev = out.get(id);
        out.set(id, { id, source: layer.source, path: f.path, raw: { ...(prev?.raw ?? {}), ...raw, id } });
      } catch (e) {
        problems.push(`${f.path}: ${(e as Error).message}`);
      }
    }
  }
  return out;
}

function build<K extends RegistryKind>(kind: K, layers: Layer[], problems: string[]): Registry<RegistryValues[K]> {
  const reg: Registry<RegistryValues[K]> = new Map();
  for (const r of collect(kind, layers, problems).values()) {
    const res = SCHEMAS[kind].safeParse(r.raw);
    if (!res.success) {
      problems.push(`${r.path}: ${res.error.issues.map((i) => `${i.path.join(".") || "(root)"} ${i.message}`).join("; ")}`);
      continue;
    }
    const value = res.data as RegistryValues[K];
    reg.set(r.id, { id: r.id, source: r.source, path: r.path, enabled: value.enabled, value });
  }
  return reg;
}

export function loadRegistriesUnchecked(layers: Layer[]): { registries: Registries; problems: string[] } {
  const problems: string[] = [];
  const registries: Registries = {
    bots: build("bots", layers, problems),
    skills: build("skills", layers, problems),
    tools: build("tools", layers, problems),
    mcps: build("mcps", layers, problems),
    pipelines: build("pipelines", layers, problems),
    cron: build("cron", layers, problems),
    webhooks: build("webhooks", layers, problems),
    notifiers: build("notifiers", layers, problems),
  };
  return { registries, problems };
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

export { REGISTRY_KINDS };
