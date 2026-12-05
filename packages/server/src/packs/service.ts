import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stringify } from "yaml";
import type { QuestService, RepoRuntime } from "../app/quest-service.js";
import { HttpError, type Target, assertWritable } from "../app/registry-store.js";
import { configPathOf } from "../app/settings.js";
import { readYamlFile } from "../infra/config-files.js";
import type { LoadedPack } from "./discover.js";
import { entryNames, isRecord } from "./entries.js";
import { resolveConfig } from "./manifest.js";
import type { Inspection } from "./manager.js";
import { PACKS_KEY, readPackSettings } from "./settings.js";
import { type PackScope, installedPacks } from "./store.js";
import { PackError } from "./tree.js";
import type { PackView } from "./views.js";

export function scopeOf(target: Target): PackScope {
  return { kind: target.scope, root: target.dir };
}

export function otherScopes(engine: QuestService, target: Target): PackScope[] {
  return target.scope === "project" && engine.home !== null ? [{ kind: "user", root: engine.home }] : [];
}

export function removeInstalledPack(engine: QuestService, target: Target, id: string, force: boolean): string[] {
  const projectScopes: PackScope[] =
    target.scope === "user" && !force
      ? Array.from(engine.config.repos.values(), (repo) => ({ kind: "project", root: join(repo.path, ".arise") }))
      : [];
  return engine.packs.remove(scopeOf(target), id, force, projectScopes);
}

function packsOf(engine: QuestService, repo: RepoRuntime | undefined): LoadedPack[] {
  return repo === undefined ? engine.config.basePacks : repo.packs;
}

function scopeRoot(engine: QuestService, repo: RepoRuntime | undefined, tier: LoadedPack["tier"]): string | null {
  if (tier === "user") return engine.home;
  return tier === "project" && repo !== undefined ? `${repo.path}/.arise` : null;
}

function lockInfo(engine: QuestService, repo: RepoRuntime | undefined, pack: LoadedPack) {
  const root = scopeRoot(engine, repo, pack.tier);
  const kind = pack.tier === "project" ? "project" : "user";
  const found = root === null ? [] : installedPacks({ kind, root });
  return found.find((installed) => installed.id === pack.id)?.entry;
}

function statusOf(pack: LoadedPack): PackView["status"] {
  if (pack.problems.length > 0) return "invalid";
  return pack.enabled ? "active" : "disabled";
}

export function packView(engine: QuestService, repo: RepoRuntime | undefined, pack: LoadedPack): PackView {
  const entry = lockInfo(engine, repo, pack);
  const status = statusOf(pack);
  return {
    id: pack.id,
    version: pack.version,
    tier: pack.tier,
    origin: pack.origin,
    enabled: pack.enabled,
    status,
    problems: pack.problems,
    warnings: pack.warnings,
    description: pack.manifest.description,
    arise: pack.manifest.arise,
    permissions: pack.manifest.permissions,
    requires: pack.manifest.requires,
    configSchema: pack.manifest.config ?? null,
    config: pack.config,
    provides: entryNames(pack.dir),
    source: entry?.source ?? null,
    commit: entry?.commit ?? null,
    hash: entry?.hash ?? null,
    explicit: entry?.explicit ?? true,
    dependencies: entry?.dependencies ?? {},
  };
}

export function listPacks(engine: QuestService, repo: RepoRuntime | undefined) {
  const packs = packsOf(engine, repo);
  return { packs: packs.map((pack) => packView(engine, repo, pack)), problems: packs.flatMap((pack) => pack.problems) };
}

export function findPack(engine: QuestService, repo: RepoRuntime | undefined, id: string): PackView {
  const pack = packsOf(engine, repo).find((candidate) => candidate.id === id);
  if (pack === undefined) throw new HttpError(404, `unknown pack ${id}`);
  return packView(engine, repo, pack);
}

export function describeFailure(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  if (error instanceof PackError) return new HttpError(error.message.startsWith("blocked:") ? 409 : 422, error.message);
  return new HttpError(500, error instanceof Error ? error.message : String(error));
}

export function applyInspection(
  engine: QuestService,
  inspection: Inspection | undefined,
  confirm: string,
): { installed: string[]; reloadProblems: string[] } {
  if (inspection === undefined) throw new HttpError(404, "this inspection has expired or was already used; inspect again");
  try {
    const installed = engine.packs.confirm(inspection.token, confirm);
    return { installed, reloadProblems: engine.reloadAll() };
  } catch (error) {
    throw describeFailure(error);
  }
}

export interface SettingsPatch {
  enabled?: boolean | undefined;
  config?: Record<string, unknown> | undefined;
}

function packOf(engine: QuestService, target: Target, id: string): LoadedPack {
  const packs = target.repo === undefined ? engine.config.basePacks : target.repo.packs;
  const found = packs.find((pack) => pack.id === id);
  if (found === undefined) throw new HttpError(404, `unknown pack ${id}`);
  return found;
}

export function integrationOf(engine: QuestService, pack: LoadedPack): string | null {
  if (pack.tier !== "builtin") return null;
  return engine.config.baseSet.list.find((entry) => entry.dir === pack.dir)?.id ?? null;
}

function assertEnabledWritable(engine: QuestService, pack: LoadedPack, patch: SettingsPatch): void {
  if (patch.enabled === undefined || pack.tier !== "builtin") return;
  const owner = integrationOf(engine, pack);
  const target = owner === null ? "the owning integration" : `integration ${owner}`;
  const route = owner === null ? "/api/integrations/<id>" : `/api/integrations/${owner}`;
  throw new HttpError(409, `enabled of ${pack.id} is owned by ${target}; use PATCH ${route}`);
}

export function writePackSettings(
  engine: QuestService,
  target: Target,
  id: string,
  patch: SettingsPatch,
): { path: string; reloadProblems: string[] } {
  const pack = packOf(engine, target, id);
  assertEnabledWritable(engine, pack, patch);
  const path = configPathOf(target);
  assertWritable(path);
  const doc = readYamlFile(path);
  const current = readPackSettings(
    target.scope === "user" ? target.dir : null,
    target.scope === "project" ? (target.repo?.path ?? null) : null,
  );
  const existing = current.settings[id];
  const enabled = patch.enabled ?? existing?.enabled;
  const next = { ...(enabled === undefined ? {} : { enabled }), config: patch.config ?? existing?.config ?? {} };
  const checked = resolveConfig(pack.manifest, next.config);
  if (checked.problems.length > 0) throw new HttpError(422, "pack config validation failed", checked.problems);
  const packs = isRecord(doc[PACKS_KEY]) ? { ...doc[PACKS_KEY] } : {};
  packs[id] = next;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, stringify({ ...doc, [PACKS_KEY]: packs }));
  return { path, reloadProblems: engine.reloadAll() };
}
