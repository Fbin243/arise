import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parse, stringify } from "yaml";
import {
  type Entry,
  type Layer,
  type Registries,
  type RegistryKind,
  checkEntry,
  formatProblem,
  parseSource,
  parseFrontmatter,
  standardLayers,
} from "@arise/core";
import { sourceRoot } from "../boot/assets.js";
import { originOf } from "../packs/registry.js";
import type { QuestService, RepoRuntime } from "./quest-service.js";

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

const LABELS: Record<RegistryKind, string> = {
  agents: "agent",
  skills: "skill",
  tools: "tool",
  mcps: "mcp",
  pipelines: "pipeline",
  cron: "cron",
  webhooks: "webhook",
  channels: "channel",
  triggers: "trigger",
  watchers: "watcher",
};

function realish(p: string): string {
  let cur = resolve(p);
  const tail: string[] = [];
  while (!existsSync(cur) && dirname(cur) !== cur) {
    tail.unshift(cur.slice(dirname(cur).length + 1));
    cur = dirname(cur);
  }
  return join(realpathSync(cur), ...tail);
}

export function insideAriseTree(path: string, root: string | null = sourceRoot()): boolean {
  if (root === null) return false;
  const rel = relative(realish(root), realish(path));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function assertWritable(path: string, root: string | null = sourceRoot()): void {
  if (insideAriseTree(path, root)) throw new HttpError(403, `refusing to write inside the arise source tree: ${path}`);
}

export interface Target {
  scope: Scope;
  dir: string;
  repo: RepoRuntime | undefined;
}

export function repoOf(engine: QuestService, ref: string | undefined): RepoRuntime | undefined {
  if (ref === undefined || ref === "") return undefined;
  try {
    return engine.config.repoByRef(ref);
  } catch {
    throw new HttpError(404, `unknown repo ${ref}`);
  }
}

export function targetOf(engine: QuestService, scope: string | undefined, repoRef: string | undefined): Target {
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

export function layersFor(engine: QuestService, repo: RepoRuntime | undefined): Layer[] {
  return standardLayers(engine.home, repo?.path ?? null, engine.config.defaultsDir, (repo?.set ?? engine.config.baseSet).layers());
}

export interface Snapshot {
  registries: Registries;
  problems: string[];
  warnings: string[];
}

export function snapshot(engine: QuestService, repo: RepoRuntime | undefined): Snapshot {
  const resolved = engine.config.resolveFor(
    repo?.path ?? null,
    repo?.set ?? engine.config.baseSet,
    repo?.config ?? engine.config.baseConfig,
  );
  return { registries: resolved.registries, problems: resolved.problems, warnings: resolved.warnings };
}

export function problemsFor(kind: RegistryKind, id: string, path: string, problems: string[]): string[] {
  const label = LABELS[kind];
  return problems.filter((p) => p.startsWith(`${label} ${id}:`) || p.startsWith(`${label} ${id} `) || p.startsWith(`${path}:`));
}

export interface EntryView {
  id: string;
  source: Entry<unknown>["source"];
  origin: string | null;
  enabled: boolean;
  path: string;
  value: Record<string, unknown>;
  problems: string[];
  warnings: string[];
}

function view(kind: RegistryKind, e: Entry<unknown>, problems: string[], warnings: string[]): EntryView {
  return {
    id: e.id,
    source: e.source,
    origin: originOf(e)?.origin ?? null,
    enabled: e.enabled,
    path: e.path,
    value: typeof e.value === "object" && e.value !== null && !Array.isArray(e.value) ? Object.fromEntries(Object.entries(e.value)) : {},
    problems: problemsFor(kind, e.id, e.path, problems),
    warnings: problemsFor(kind, e.id, e.path, warnings),
  };
}

export function entriesOf(r: Registries, kind: RegistryKind): Entry<unknown>[] {
  const reg: Map<string, Entry<unknown>> = r[kind];
  return [...reg.values()];
}

export function listEntries(
  engine: QuestService,
  kind: RegistryKind,
  repo: RepoRuntime | undefined,
): { items: EntryView[]; problems: string[]; warnings: string[] } {
  const snap = snapshot(engine, repo);
  const items = entriesOf(snap.registries, kind)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((e) => view(kind, e, snap.problems, snap.warnings));
  return { items, problems: snap.problems, warnings: snap.warnings };
}

function lookup(r: Registries, kind: RegistryKind, id: string): Entry<unknown> | undefined {
  const reg: Map<string, Entry<unknown>> = r[kind];
  return reg.get(id);
}

function rawEntry(dir: string, kind: RegistryKind, id: string, source: "user" | "project"): Entry<unknown> | undefined {
  if (!/^[\w][\w.-]*$/.test(id)) return undefined;
  const path = entryPaths(kind, dir, id).find(
    (file) =>
      (kind !== "agents" || !file.endsWith(".md")) && statSync(file, { throwIfNoEntry: false })?.isFile() && insideAriseTree(file, dir),
  );
  return path === undefined ? undefined : { id, source, path, enabled: false, value: {} };
}

function diskEntry(engine: QuestService, ref: { kind: RegistryKind; id: string; repo: RepoRuntime | undefined }, snap: Snapshot) {
  const { kind, id, repo } = ref;
  const resolved = lookup(snap.registries, kind, id);
  if (resolved?.source === "project") return resolved;
  const project = repo === undefined ? undefined : rawEntry(join(repo.path, ".arise"), kind, id, "project");
  if (project !== undefined && problemsFor(kind, id, project.path, snap.problems).length > 0) return project;
  if (resolved?.source === "user") return resolved;
  const user = engine.home === null ? undefined : rawEntry(engine.home, kind, id, "user");
  if (user !== undefined && problemsFor(kind, id, user.path, snap.problems).length > 0) return user;
  return resolved;
}

export function getEntry(engine: QuestService, kind: RegistryKind, id: string, repo: RepoRuntime | undefined) {
  const snap = snapshot(engine, repo);
  const e = diskEntry(engine, { kind, id, repo }, snap);
  if (!e) throw new HttpError(404, `unknown ${LABELS[kind]} ${id}`);
  const files: Record<string, string> = {};
  for (const f of [e.path, ...(kind === "agents" ? [e.path.replace(/\.ya?ml$/, ".md")] : [])]) {
    if (f !== "config.yaml" && existsSync(f)) files[f] = readFileSync(f, "utf8");
  }
  const detail = { ...view(kind, e, snap.problems, snap.warnings), files };
  try {
    return { ...detail, doc: rawDocOf(kind, e.path, "") ?? null };
  } catch (error) {
    return { ...detail, problems: [...detail.problems, error instanceof Error ? error.message : String(error)], doc: null };
  }
}

export function entryPaths(kind: RegistryKind, dir: string, id: string): string[] {
  const root = join(dir, kind);
  if (kind === "skills") return [join(root, id, "SKILL.md")];
  const base = [join(root, `${id}.yaml`), join(root, `${id}.yml`)];
  return kind === "agents" ? [...base, join(root, `${id}.md`)] : base;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

interface SaveBody {
  value?: unknown;
  raw?: unknown;
  system?: unknown;
}

export function inputValue(kind: RegistryKind, body: Record<string, unknown>): Record<string, unknown> {
  const input = body as SaveBody;
  if (isRecord(input.value)) return { ...input.value };
  if (typeof input.raw !== "string") throw new HttpError(400, "body needs value (object) or raw (string)");
  if (kind === "skills") {
    const { meta, body: text } = parseFrontmatter(input.raw);
    return { ...meta, body: text };
  }
  const doc: unknown = parse(input.raw);
  if (doc !== null && doc !== undefined && !isRecord(doc)) throw new HttpError(400, "raw must be a YAML mapping");
  const out = isRecord(doc) ? { ...doc } : {};
  if (kind === "agents" && typeof input.system === "string") out["system"] = input.system;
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
  const yamlValue = kind === "agents" ? rest : value;
  files.set(join(root, `${id}.yaml`), stringify({ ...yamlValue, id }));
  if (kind === "agents" && typeof system === "string") files.set(join(root, `${id}.md`), `${system}\n`);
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

function contexts(engine: QuestService, t: Target): (RepoRuntime | undefined)[] {
  return t.scope === "project" ? [t.repo] : [undefined, ...engine.config.repos.values()];
}

function allProblems(engine: QuestService, t: Target): Set<string> {
  return new Set(contexts(engine, t).flatMap((r) => snapshot(engine, r).problems));
}

export interface SaveResult {
  id: string;
  scope: Scope;
  paths: string[];
  reloadProblems: string[];
}

function commit(engine: QuestService, t: Target, files: Map<string, string | null>): string[] {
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

interface Prepared {
  value: Record<string, unknown>;
  problems: string[];
}

function prepare(kind: RegistryKind, id: string, body: Record<string, unknown>, t: Target): Prepared {
  const file = entryPaths(kind, t.dir, id)[0] ?? `${kind}/${id}.yaml`;
  const input: Record<string, unknown> = { ...inputValue(kind, body), id };
  const text = typeof body["raw"] === "string" ? body["raw"] : stringify(input);
  const { source, problems: syntax } = parseSource(file, text);
  if (syntax.length > 0) return { value: input, problems: syntax.map(formatProblem) };
  const checked = checkEntry(kind, input, id, { source });
  return { value: input, problems: checked.ok ? [] : checked.problems.map(formatProblem) };
}

export interface EntryRef {
  kind: RegistryKind;
  id: string;
  target: Target;
}

export function saveEntry(engine: QuestService, ref: EntryRef, body: Record<string, unknown>): SaveResult {
  const { kind, id, target: t } = ref;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) throw new HttpError(400, `bad id ${id}`);
  let prepared: Prepared;
  try {
    prepared = prepare(kind, id, body, t);
  } catch (error) {
    throw new HttpError(422, error instanceof Error ? error.message : String(error));
  }
  if (prepared.problems.length > 0) throw new HttpError(422, "schema validation failed", prepared.problems);
  const files = serialize(kind, t.dir, id, prepared.value);
  const reloadProblems = commit(engine, t, files);
  return { id, scope: t.scope, paths: [...files].filter(([, c]) => c !== null).map(([p]) => p), reloadProblems };
}

function rawDocOf(kind: RegistryKind, path: string, dir: string): Record<string, unknown> | undefined {
  if (!path.startsWith(dir) || !existsSync(path)) return undefined;
  if (kind === "skills") {
    const { meta, body } = parseFrontmatter(readFileSync(path, "utf8"));
    return { ...meta, body };
  }
  const doc: unknown = parse(readFileSync(path, "utf8"));
  const record = isRecord(doc) ? { ...doc } : {};
  const md = path.replace(/\.ya?ml$/, ".md");
  if (kind === "agents" && existsSync(md)) record["system"] = readFileSync(md, "utf8").trim();
  return record;
}

export function setEnabled(engine: QuestService, ref: EntryRef, enabled: boolean): SaveResult {
  const { kind, id, target: t } = ref;
  const snap = snapshot(engine, t.repo);
  const e = lookup(snap.registries, kind, id);
  if (!e) throw new HttpError(404, `unknown ${LABELS[kind]} ${id}`);
  const pack = e.source === "builtin" ? undefined : originOf(e);
  if (pack !== undefined)
    throw new HttpError(
      409,
      `${LABELS[kind]} ${e.id} belongs to ${pack.origin}; disable the pack or define a ${LABELS[kind]} ${pack.short} of your own to override it`,
    );
  const own = rawDocOf(kind, e.path, t.dir) ?? {};
  const files = serialize(kind, t.dir, id, { ...own, enabled });
  const reloadProblems = commit(engine, t, files);
  return { id, scope: t.scope, paths: [...files].filter(([, c]) => c !== null).map(([p]) => p), reloadProblems };
}

export function deleteEntry(
  engine: QuestService,
  kind: RegistryKind,
  id: string,
  t: Target,
): { deleted: string[]; reloadProblems: string[] } {
  const present = entryPaths(kind, t.dir, id).filter((p) => existsSync(p));
  if (present.length === 0) {
    const snap = snapshot(engine, t.repo);
    const e = lookup(snap.registries, kind, id);
    const pack = e === undefined || e.source === "builtin" ? undefined : originOf(e);
    if (pack !== undefined) throw new HttpError(409, `${LABELS[kind]} ${id} belongs to ${pack.origin}; remove the pack to remove it`);
    if (e?.source === "builtin") throw new HttpError(409, `${LABELS[kind]} ${id} is builtin; disable it instead`);
    throw new HttpError(404, `${LABELS[kind]} ${id} has no ${t.scope} file`);
  }
  const files = new Map<string, string | null>(present.map((p) => [p, null]));
  const reloadProblems = commit(engine, t, files);
  if (kind === "skills") rmSync(join(t.dir, "skills", id), { recursive: true, force: true });
  return { deleted: present, reloadProblems };
}
