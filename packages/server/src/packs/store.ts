import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Lock, type LockEntry, readLock, writeLock } from "./lock.js";
import { type Manifest, readManifest } from "./manifest.js";
import { PackError, hashTree, listTree } from "./tree.js";
import { type IntegrationRequirement, type IntegrationStates, requirementsOf } from "./integration-check.js";

export type ScopeKind = "user" | "project";

export interface PackScope {
  kind: ScopeKind;
  root: string;
}

export interface InstalledPack {
  id: string;
  version: string;
  scope: ScopeKind;
  dir: string;
  entry: LockEntry;
  manifest: Manifest | undefined;
  problems: string[];
}

export function packsDir(scope: PackScope): string {
  return join(scope.root, "packs");
}

export function stagingDir(scope: PackScope): string {
  return join(packsDir(scope), ".staging");
}

export function lockPathOf(scope: PackScope): string {
  return join(scope.root, "packs.lock");
}

export function installDir(scope: PackScope, id: string, version: string): string {
  return join(packsDir(scope), ...id.split("/"), version);
}

export function readScopeLock(scope: PackScope): Lock {
  return readLock(lockPathOf(scope));
}

export function installedPacks(scope: PackScope): InstalledPack[] {
  const lock = readScopeLock(scope);
  return Object.entries(lock.packs).map(([id, entry]) => {
    const dir = installDir(scope, id, entry.version);
    if (!existsSync(dir)) {
      return {
        id,
        version: entry.version,
        scope: scope.kind,
        dir,
        entry,
        manifest: undefined,
        problems: [`pack ${id}@${entry.version} is locked but not installed (run restore)`],
      };
    }
    const read = readManifest(dir);
    const problems = read.problems.map((problem) => `pack ${id}@${entry.version}: ${problem}`);
    if (read.manifest !== undefined && (read.manifest.id !== id || read.manifest.version !== entry.version)) {
      problems.push(`pack ${id}@${entry.version}: manifest says ${read.manifest.id}@${read.manifest.version}`);
    }
    return { id, version: entry.version, scope: scope.kind, dir, entry, manifest: read.manifest, problems };
  });
}

export interface Placement {
  id: string;
  version: string;
  stage: string;
  hash: string;
  entry: LockEntry;
}

function lockTree(dir: string): void {
  for (const file of listTree(dir)) {
    chmodSync(join(dir, ...file.path.split("/")), file.executable ? 0o555 : 0o444);
  }
}

function place(scope: PackScope, item: Placement): void {
  const target = installDir(scope, item.id, item.version);
  if (existsSync(target)) {
    if (hashTree(target) !== item.hash) {
      throw new PackError(
        `${item.id}@${item.version} is already installed with different content; versions are immutable (remove it first)`,
      );
    }
    rmSync(item.stage, { recursive: true, force: true });
    return;
  }
  mkdirSync(dirname(target), { recursive: true });
  renameSync(item.stage, target);
  lockTree(target);
}

export function pruneEmpty(scope: PackScope, dir: string): void {
  const stop = packsDir(scope);
  let current = dir;
  while (current.startsWith(`${stop}/`) && existsSync(current) && readdirSync(current).length === 0) {
    rmSync(current, { recursive: true });
    current = dirname(current);
  }
}

function removeVersion(scope: PackScope, id: string, version: string): void {
  const dir = installDir(scope, id, version);
  if (!existsSync(dir)) return;
  for (const file of listTree(dir)) chmodSync(join(dir, ...file.path.split("/")), 0o644);
  rmSync(dir, { recursive: true, force: true });
  pruneEmpty(scope, dirname(dir));
}

export function activate(scope: PackScope, placements: readonly Placement[]): void {
  for (const item of placements) {
    if (hashTree(item.stage) !== item.hash) throw new PackError(`${item.id}: staged content changed after inspection; inspect again`);
    const target = installDir(scope, item.id, item.version);
    if (existsSync(target) && hashTree(target) !== item.hash) {
      throw new PackError(`${item.id}@${item.version} is immutable; remove it first`);
    }
  }
  const lock = readScopeLock(scope);
  const next: Lock = { ...lock, packs: { ...lock.packs } };
  const superseded: Array<{ id: string; version: string }> = [];
  for (const item of placements) {
    place(scope, item);
    const previous = next.packs[item.id];
    if (previous !== undefined && previous.version !== item.version) superseded.push({ id: item.id, version: previous.version });
    next.packs[item.id] = item.entry;
  }
  writeLock(lockPathOf(scope), next);
  for (const old of superseded) removeVersion(scope, old.id, old.version);
}

function dependentsOf(lock: Lock, id: string): string[] {
  return Object.entries(lock.packs)
    .filter(([other, entry]) => other !== id && id in entry.dependencies)
    .map(([other]) => other);
}

function projectDependents(scopes: readonly PackScope[]): Map<string, Set<string>> {
  const byDependency = new Map<string, Set<string>>();
  for (const scope of scopes) {
    const packs = installedPacks(scope);
    const supplied = new Set(packs.filter((pack) => pack.manifest !== undefined && pack.problems.length === 0).map((pack) => pack.id));
    for (const { id, entry } of packs) {
      for (const dependency of Object.keys(entry.dependencies)) {
        if (supplied.has(dependency)) continue;
        const dependents = byDependency.get(dependency) ?? new Set<string>();
        dependents.add(id);
        byDependency.set(dependency, dependents);
      }
    }
  }
  return byDependency;
}

function removeWithOrphans(scope: PackScope, id: string, lock: Lock, projectUses: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  const removed: string[] = [];
  const queue = [id];
  const packs = { ...lock.packs };
  while (queue.length > 0) {
    const current = queue.shift();
    const entry = current === undefined ? undefined : packs[current];
    if (current === undefined || entry === undefined) continue;
    delete packs[current];
    removed.push(current);
    removeVersion(scope, current, entry.version);
    for (const dep of Object.keys(entry.dependencies)) {
      const candidate = packs[dep];
      const stillNeeded = projectUses.has(dep) || Object.values(packs).some((other) => dep in other.dependencies);
      if (candidate !== undefined && !candidate.explicit && !stillNeeded) queue.push(dep);
    }
  }
  writeLock(lockPathOf(scope), { ...lock, packs });
  return removed;
}

export function removePack(scope: PackScope, id: string, options: { force: boolean; projectScopes: readonly PackScope[] }): string[] {
  const lock = readScopeLock(scope);
  if (lock.packs[id] === undefined) throw new PackError(`${id} is not installed in the ${scope.kind} scope`);
  const projectUses = projectDependents(scope.kind === "user" && !options.force ? options.projectScopes : []);
  if (!options.force) {
    const dependents = new Set([...dependentsOf(lock, id), ...(projectUses.get(id) ?? [])]);
    if (dependents.size > 0) throw new PackError(`${id} is required by ${[...dependents].sort().join(", ")}`);
  }
  return removeWithOrphans(scope, id, lock, projectUses);
}

export interface VerifyResult {
  id: string;
  version: string;
  ok: boolean;
  problems: string[];
  integrations: IntegrationRequirement[];
}

export function verifyScope(scope: PackScope, states: IntegrationStates = new Map()): VerifyResult[] {
  const results: VerifyResult[] = [];
  for (const pack of installedPacks(scope)) {
    const problems: string[] = [];
    if (!existsSync(pack.dir)) problems.push("not installed");
    else {
      const actual = hashTree(pack.dir);
      if (actual !== pack.entry.hash) problems.push(`content hash ${actual} differs from the locked ${pack.entry.hash}`);
    }
    const integrations = requirementsOf(pack.manifest?.requires.integrations ?? [], states);
    for (const { id, state } of integrations) {
      if (state !== "ok") problems.push(`requires integration ${id}, which is ${state === "missing" ? "missing" : "disabled"}`);
    }
    results.push({ id: pack.id, version: pack.version, ok: problems.length === 0, problems, integrations });
  }
  return results;
}
