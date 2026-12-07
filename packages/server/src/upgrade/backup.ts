import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  lstatSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { checkDatabaseFile, consolidateDatabaseFile } from "@arise/core";
import { BACKUP_EXCLUDES, inventoryHome } from "./backup-scope.js";
import { assertNoControlFiles } from "./control-files.js";
import { type DurabilityDeps, fsyncPath, writeAtomic } from "./fsio.js";
import { canonicalRoot, checkedPath, ensureDirectory, validatedId } from "./path-safety.js";
import { type OwnedTree, createOwnedTree, ownedTree, removeOwnedTree } from "./safe-tree.js";
import { parseSnapshotManifest } from "./snapshot-safety.js";
import { type RestoreDeps, restoreWithLedger } from "./restore-files.js";

export interface SnapshotManifest {
  schema: 1 | 2;
  id: string;
  createdAt: number;
  excluded: readonly string[];
  files: { rel: string; size: number; sha256: string; mode: number }[];
  dirs: string[];
  symlinks: { rel: string; target: string }[];
  external: string[];
}

export class BackupError extends Error {
  constructor(
    readonly code: "snapshot-failed" | "snapshot-incomplete" | "snapshot-corrupt" | "restore-failed",
    message: string,
  ) {
    super(message);
    this.name = "BackupError";
  }
}

export interface BackupDeps {
  copy: (from: string, to: string) => void;
  now: () => number;
  io?: DurabilityDeps;
}

const defaults: BackupDeps = { copy: (from, to) => copyFileSync(from, to), now: () => Date.now() };
const COMPLETE = "COMPLETE";
const DATABASE = "arise.db";

export function snapshotRoot(home: string): string {
  return checkedPath(home, "backups/upgrades");
}

export function snapshotDir(home: string, id: string): string {
  return checkedPath(home, `backups/upgrades/${validatedId(id)}`);
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function copyTree(home: string, tree: string, deps: BackupDeps): void {
  const inventory = inventoryHome(home);
  if (inventory.truncated) throw new BackupError("snapshot-failed", "home inventory is truncated");
  mkdirSync(tree, { recursive: true, mode: 0o700 });
  for (const dir of inventory.dirs) mkdirSync(join(tree, dir), { recursive: true, mode: 0o700 });
  for (const file of inventory.files) {
    const target = join(tree, file.rel);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    deps.copy(join(home, file.rel), target);
    chmodSync(target, file.mode);
    fsyncPath(target, deps.io);
  }
  for (const dir of [...inventory.dirs].sort((a, b) => b.length - a.length)) fsyncPath(join(tree, dir), deps.io);
  fsyncPath(tree, deps.io);
}

function normalizeDatabase(tree: string, io: DurabilityDeps | undefined): void {
  const database = join(tree, DATABASE);
  if (!existsSync(database)) return;
  consolidateDatabaseFile(database);
  for (const suffix of ["-wal", "-shm"]) rmSync(`${database}${suffix}`, { force: true });
  const check = checkDatabaseFile(database);
  if (check.integrity !== "ok") throw new BackupError("snapshot-failed", `database integrity check failed: ${check.integrity}`);
  fsyncPath(database, io);
  fsyncPath(tree, io);
}

function manifestOf(home: string, tree: string, id: string, now: number): SnapshotManifest {
  const inventory = inventoryHome(tree);
  const live = inventoryHome(home);
  return {
    schema: 2,
    id,
    createdAt: now,
    excluded: BACKUP_EXCLUDES,
    files: inventory.files.map((file) => ({ rel: file.rel, size: file.size, sha256: sha256(join(tree, file.rel)), mode: file.mode })),
    dirs: inventory.dirs,
    symlinks: live.symlinks,
    external: live.symlinks.map((link) => link.target).filter((target) => target.startsWith("/")),
  };
}

export function createSnapshot(home: string, id: string, deps: BackupDeps = defaults): { dir: string; manifest: SnapshotManifest } {
  const final = snapshotDir(home, id);
  const partial = `${final}.partial`;
  let owned: OwnedTree | undefined;
  try {
    const root = ensureDirectory(home, "backups/upgrades");
    if (existsSync(final)) throw new BackupError("snapshot-failed", "snapshot already exists");
    owned = createOwnedTree(root, basename(partial), "snapshot", id);
    const tree = join(partial, "tree");
    copyTree(home, tree, deps);
    normalizeDatabase(tree, deps.io);
    const manifest = manifestOf(home, tree, id, deps.now());
    writeAtomic(join(partial, "manifest.json"), JSON.stringify(manifest), 0o600, deps.io);
    writeAtomic(join(partial, COMPLETE), `${id}\n`, 0o600, deps.io);
    (deps.io?.rename ?? renameSync)(partial, final);
    fsyncPath(dirname(final), deps.io);
    return { dir: final, manifest };
  } catch (error) {
    if (owned !== undefined && existsSync(partial)) removeOwnedTree(owned);
    if (error instanceof BackupError) throw error;
    throw new BackupError("snapshot-failed", error instanceof Error ? error.message : String(error));
  }
}

export function readManifest(dir: string): SnapshotManifest {
  canonicalRoot(dir);
  const marker = checkedPath(dir, COMPLETE);
  if (!existsSync(marker)) throw new BackupError("snapshot-incomplete", "the snapshot has no completion marker");
  try {
    const parsed = parseSnapshotManifest(JSON.parse(readFileSync(checkedPath(dir, "manifest.json"), "utf8")));
    if (parsed.id !== basename(dir) || readFileSync(marker, "utf8") !== `${parsed.id}\n`) throw new Error("snapshot identity mismatch");
    return parsed;
  } catch (error) {
    throw new BackupError("snapshot-corrupt", error instanceof Error ? error.message : String(error));
  }
}

export function verifySnapshot(dir: string): string[] {
  const manifest = readManifest(dir);
  const problems: string[] = [];
  for (const file of manifest.files) {
    const path = checkedPath(dir, `tree/${file.rel}`);
    if (!existsSync(path)) problems.push(`${file.rel}: missing`);
    else if (!lstatSync(path).isFile() || statSync(path).size !== file.size || sha256(path) !== file.sha256)
      problems.push(`${file.rel}: content differs`);
  }
  return problems;
}

export function restoreSnapshot(home: string, dir: string, failed: string, deps: RestoreDeps = {}): void {
  const problems = verifySnapshot(dir);
  if (problems.length > 0) throw new BackupError("snapshot-corrupt", `snapshot does not verify: ${problems.slice(0, 3).join("; ")}`);
  const manifest = readManifest(dir);
  const base = canonicalRoot(home);
  if (dir !== snapshotDir(base, manifest.id) || checkedPath(dirname(failed), basename(failed)) !== join(dir, "failed"))
    throw new BackupError("restore-failed", "restore paths are not bound to the snapshot");
  checkedPath(dir, "failed/tree");
  for (const rel of [...manifest.dirs, ...manifest.files.map((file) => file.rel)]) checkedPath(base, rel);
  for (const link of manifest.symlinks) {
    if (dirname(link.rel) !== ".") checkedPath(base, dirname(link.rel));
  }
  try {
    restoreWithLedger(base, dir, manifest, deps);
  } catch (error) {
    throw new BackupError("restore-failed", error instanceof Error ? error.message : String(error));
  }
}

export function pruneSnapshots(home: string, keep: number, protectedIds: readonly string[]): string[] {
  if (!Number.isSafeInteger(keep) || keep < 2) throw new Error("at least two snapshots must be retained");
  for (const id of protectedIds) validatedId(id);
  if (!existsSync(home)) return [];
  const root = snapshotRoot(home);
  if (!existsSync(root)) return [];
  const complete = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.endsWith(".partial") && existsSync(join(root, entry.name, COMPLETE)))
    .map((entry) => ({ id: entry.name, at: readManifest(join(root, entry.name)).createdAt }))
    .sort((a, b) => b.at - a.at);
  const removable = complete.filter((entry) => !protectedIds.includes(entry.id)).slice(keep);
  const removed: string[] = [];
  for (const entry of removable) {
    const tree = ownedTree(root, entry.id, "snapshot", entry.id);
    if (tree === undefined) continue;
    assertNoControlFiles(join(root, entry.id));
    removeOwnedTree(tree);
    removed.push(entry.id);
  }
  return removed;
}

export function writeEvidenceNote(dir: string, text: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "NOTE.txt"), `${text}\n`, { mode: 0o600 });
}
