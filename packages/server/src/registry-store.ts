import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parse, stringify } from "yaml";
import {
  type Entry,
  type Layer,
  REGISTRY_KINDS,
  type Registries,
  type RegistryKind,
  SCHEMAS,
  applyAgentOverrides,
  loadRegistriesUnchecked,
  parseFrontmatter,
  standardLayers,
  validateRegistries,
} from "@arise/core";
import type { Engine, RepoRuntime } from "./engine.js";
import { cronProblem } from "./scheduler.js";

export type Scope = "user" | "project";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
  }
}

export const ARISE_ROOT = resolve(import.meta.dir, "../../..");

const LABELS: Record<RegistryKind, string> = {
  bots: "bot",
  skills: "skill",
  tools: "tool",
  mcps: "mcp",
  watchers: "watcher",
  pipelines: "pipeline",
  triggers: "trigger",
};

export function isRegistryKind(v: string): v is RegistryKind {
  return (REGISTRY_KINDS as readonly string[]).includes(v);
}

function realish(p: string): string {
  let cur = resolve(p);
  const tail: string[] = [];
  while (!existsSync(cur) && dirname(cur) !== cur) {
    tail.unshift(cur.slice(dirname(cur).length + 1));
    cur = dirname(cur);
  }
  return join(realpathSync(cur), ...tail);
}

export function insideAriseTree(path: string, root = ARISE_ROOT): boolean {
  const rel = relative(realish(root), realish(path));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function assertWritable(path: string, root = ARISE_ROOT): void {
  if (insideAriseTree(path, root)) throw new HttpError(403, `refusing to write inside the arise source tree: ${path}`);
}

export interface Target {
  scope: Scope;
  dir: string;
  repo: RepoRuntime | undefined;
}

export function repoOf(engine: Engine, ref: string | undefined): RepoRuntime | undefined {
  if (ref === undefined || ref === "") return undefined;
  try {
    return engine.repoByRef(ref);
  } catch {
    throw new HttpError(404, `unknown repo ${ref}`);
  }
}

export function targetOf(engine: Engine, scope: string | undefined, repoRef: string | undefined): Target {
  const repo = repoOf(engine, repoRef);
  if (scope === "project") {
    if (repo === undefined) throw new HttpError(400, "scope=project needs repo");
    return { scope: "project", dir: join(repo.path, ".arise"), repo };
  }
  if (scope !== undefined && scope !== "" && scope !== "user") throw new HttpError(400, `bad scope ${scope}`);
  const home = engine.home;
  if (home === null) throw new HttpError(503, "no arise home configured");
  return { scope: "user", dir: home, repo };
}

export function layersFor(engine: Engine, repo: RepoRuntime | undefined): Layer[] {
  return standardLayers(engine.home, repo?.path ?? null);
}

export interface Snapshot {
  registries: Registries;
  problems: string[];
}

export function snapshot(engine: Engine, repo: RepoRuntime | undefined): Snapshot {
  const { registries, problems } = loadRegistriesUnchecked(layersFor(engine, repo));
  const merged = { ...registries, bots: applyAgentOverrides(registries.bots, repo?.config.agents ?? {}) };
  const cron = [...merged.triggers.values()].flatMap((e) => {
    const p = e.value.cron === undefined ? null : cronProblem(e.value.cron, e.value.timezone);
    return p === null ? [] : [`trigger ${e.id}: bad cron: ${p}`];
  });
  const options = [...merged.watchers.values()].flatMap((e) => {
    const k = engine.kinds.watchers.get(e.value.kind);
    return k === undefined ? [] : k.validate(e.value.with).map((p) => `watcher ${e.id}: with.${p}`);
  });
  return { registries: merged, problems: [...problems, ...validateRegistries(merged, engine.kinds.sets()), ...cron, ...options] };
}

export function problemsFor(kind: RegistryKind, id: string, path: string, problems: string[]): string[] {
  const label = LABELS[kind];
  return problems.filter((p) => p.startsWith(`${label} ${id}:`) || p.startsWith(`${label} ${id} `) || p.startsWith(`${path}:`));
}

export interface EntryView {
  id: string;
  source: string;
  enabled: boolean;
  path: string;
  value: unknown;
  problems: string[];
}

function view(kind: RegistryKind, e: Entry<unknown>, problems: string[]): EntryView {
  return {
    id: e.id,
    source: e.source,
    enabled: e.enabled,
    path: e.path,
    value: e.value,
    problems: problemsFor(kind, e.id, e.path, problems),
  };
}

export function entriesOf(r: Registries, kind: RegistryKind): Entry<unknown>[] {
  const reg: Map<string, Entry<unknown>> = r[kind];
  return [...reg.values()];
}

export function listEntries(engine: Engine, kind: RegistryKind, repo: RepoRuntime | undefined): { items: EntryView[]; problems: string[] } {
  const snap = snapshot(engine, repo);
  const items = entriesOf(snap.registries, kind)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((e) => view(kind, e, snap.problems));
  return { items, problems: snap.problems };
}

export function getEntry(engine: Engine, kind: RegistryKind, id: string, repo: RepoRuntime | undefined) {
  const snap = snapshot(engine, repo);
  const e = entriesOf(snap.registries, kind).find((x) => x.id === id);
  if (!e) throw new HttpError(404, `unknown ${LABELS[kind]} ${id}`);
  const files: Record<string, string> = {};
  for (const f of [e.path, ...(kind === "bots" ? [e.path.replace(/\.ya?ml$/, ".md")] : [])]) {
    if (f !== "config.yaml" && existsSync(f)) files[f] = readFileSync(f, "utf8");
  }
  return { ...view(kind, e, snap.problems), files };
}

export function entryPaths(kind: RegistryKind, dir: string, id: string): string[] {
  const root = join(dir, kind);
  if (kind === "skills") return [join(root, id, "SKILL.md")];
  const base = [join(root, `${id}.yaml`), join(root, `${id}.yml`)];
  return kind === "bots" ? [...base, join(root, `${id}.md`)] : base;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function inputValue(kind: RegistryKind, body: Record<string, unknown>): Record<string, unknown> {
  if (isRecord(body.value)) return { ...body.value };
  if (typeof body.raw !== "string") throw new HttpError(400, "body needs value (object) or raw (string)");
  if (kind === "skills") {
    const { meta, body: text } = parseFrontmatter(body.raw);
    return { ...meta, body: text };
  }
  const doc: unknown = parse(body.raw);
  if (doc !== null && doc !== undefined && !isRecord(doc)) throw new HttpError(400, "raw must be a YAML mapping");
  const out = isRecord(doc) ? { ...doc } : {};
  if (kind === "bots" && typeof body.system === "string") out.system = body.system;
  return out;
}

export function serialize(kind: RegistryKind, dir: string, id: string, value: Record<string, unknown>): Map<string, string | null> {
  const files = new Map<string, string | null>();
  for (const p of entryPaths(kind, dir, id)) files.set(p, null);
  const root = join(dir, kind);
  if (kind === "skills") {
    const { body, id: _id, ...meta } = value;
    const head = Object.keys(meta).length > 0 ? `---\n${stringify(meta).trimEnd()}\n---\n` : "";
    files.set(join(root, id, "SKILL.md"), `${head}${typeof body === "string" ? body : ""}\n`);
    return files;
  }
  const { system, ...rest } = value;
  const yamlValue = kind === "bots" ? rest : value;
  files.set(join(root, `${id}.yaml`), stringify({ ...yamlValue, id }));
  if (kind === "bots" && typeof system === "string") files.set(join(root, `${id}.md`), `${system}\n`);
  return files;
}

function applyFiles(files: Map<string, string | null>): void {
  for (const [path, content] of files) {
    assertWritable(path);
    if (content === null) rmSync(path, { force: true });
    else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
  }
}

function backup(files: Map<string, string | null>): Map<string, string | null> {
  return new Map([...files.keys()].map((p) => [p, existsSync(p) ? readFileSync(p, "utf8") : null]));
}

function contexts(engine: Engine, t: Target): (RepoRuntime | undefined)[] {
  return t.scope === "project" ? [t.repo] : [undefined, ...engine.repos.values()];
}

function allProblems(engine: Engine, t: Target): Set<string> {
  return new Set(contexts(engine, t).flatMap((r) => snapshot(engine, r).problems));
}

export interface SaveResult {
  id: string;
  scope: Scope;
  paths: string[];
  reloadProblems: string[];
}

function commit(engine: Engine, t: Target, files: Map<string, string | null>): string[] {
  const before = allProblems(engine, t);
  const previous = backup(files);
  applyFiles(files);
  const added = [...allProblems(engine, t)].filter((p) => !before.has(p));
  if (added.length > 0) {
    applyFiles(previous);
    throw new HttpError(422, "validation failed", added);
  }
  return engine.reloadAll();
}

export function saveEntry(engine: Engine, kind: RegistryKind, id: string, body: Record<string, unknown>, t: Target): SaveResult {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) throw new HttpError(400, `bad id ${id}`);
  const value = { ...inputValue(kind, body), id };
  const parsed = SCHEMAS[kind].safeParse(value);
  if (!parsed.success) {
    throw new HttpError(
      422,
      "schema validation failed",
      parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"} ${i.message}`),
    );
  }
  const files = serialize(kind, t.dir, id, value);
  const reloadProblems = commit(engine, t, files);
  return { id, scope: t.scope, paths: [...files].filter(([, c]) => c !== null).map(([p]) => p), reloadProblems };
}

export function setEnabled(engine: Engine, kind: RegistryKind, id: string, enabled: boolean, t: Target): SaveResult {
  const snap = snapshot(engine, t.repo);
  const e = entriesOf(snap.registries, kind).find((x) => x.id === id);
  if (!e) throw new HttpError(404, `unknown ${LABELS[kind]} ${id}`);
  const value = isRecord(e.value) ? { ...e.value, enabled } : { enabled };
  return saveEntry(engine, kind, id, { value }, t);
}

export function deleteEntry(engine: Engine, kind: RegistryKind, id: string, t: Target): { deleted: string[]; reloadProblems: string[] } {
  const present = entryPaths(kind, t.dir, id).filter((p) => existsSync(p));
  if (present.length === 0) {
    const snap = snapshot(engine, t.repo);
    const e = entriesOf(snap.registries, kind).find((x) => x.id === id);
    if (e?.source === "builtin") throw new HttpError(409, `${LABELS[kind]} ${id} is builtin; disable it instead`);
    throw new HttpError(404, `${LABELS[kind]} ${id} has no ${t.scope} file`);
  }
  const files = new Map<string, string | null>(present.map((p) => [p, null]));
  const reloadProblems = commit(engine, t, files);
  if (kind === "skills") rmSync(join(t.dir, "skills", id), { recursive: true, force: true });
  return { deleted: present, reloadProblems };
}
