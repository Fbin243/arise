import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { checkDatabaseFile, consolidateDatabaseFile } from "@arise/core";
import { BACKUP_EXCLUDES, inventoryHome } from "./backup-scope.js";
import { fsyncPath, writeAtomic } from "./fsio.js";

export interface SnapshotManifest {
  schema: 1;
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
}

const defaults: BackupDeps = { copy: (from, to) => copyFileSync(from, to), now: () => Date.now() };
const COMPLETE = "COMPLETE";
const DATABASE = "arise.db";

export function snapshotRoot(home: string): string {
  return join(home, "backups", "upgrades");
}

export function snapshotDir(home: string, id: string): string {
  return join(snapshotRoot(home), id);
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function copyTree(home: string, tree: string, deps: BackupDeps): void {
  const inventory = inventoryHome(home);
  mkdirSync(tree, { recursive: true, mode: 0o700 });
  for (const dir of inventory.dirs) mkdirSync(join(tree, dir), { recursive: true, mode: 0o700 });
  for (const file of inventory.files) {
    const target = join(tree, file.rel);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    deps.copy(join(home, file.rel), target);
    chmodSync(target, file.mode);
  }
}

function normalizeDatabase(tree: string): void {
  const database = join(tree, DATABASE);
  if (!existsSync(database)) return;
  consolidateDatabaseFile(database);
  for (const suffix of ["-wal", "-shm"]) rmSync(`${database}${suffix}`, { force: true });
  const check = checkDatabaseFile(database);
  if (check.integrity !== "ok") throw new BackupError("snapshot-failed", `database integrity check failed: ${check.integrity}`);
}

function manifestOf(home: string, tree: string, id: string, now: number): SnapshotManifest {
  const inventory = inventoryHome(tree);
  const live = inventoryHome(home);
  return {
    schema: 1,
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
  rmSync(partial, { recursive: true, force: true });
  try {
    const tree = join(partial, "tree");
    copyTree(home, tree, deps);
    normalizeDatabase(tree);
    const manifest = manifestOf(home, tree, id, deps.now());
    writeAtomic(join(partial, "manifest.json"), JSON.stringify(manifest));
    writeAtomic(join(partial, COMPLETE), `${id}\n`);
    renameSync(partial, final);
    fsyncPath(dirname(final));
    return { dir: final, manifest };
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    if (error instanceof BackupError) throw error;
    throw new BackupError("snapshot-failed", error instanceof Error ? error.message : String(error));
  }
}

export function readManifest(dir: string): SnapshotManifest {
  if (!existsSync(join(dir, COMPLETE))) throw new BackupError("snapshot-incomplete", "the snapshot has no completion marker");
  const parsed: unknown = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("files" in parsed))
    throw new BackupError("snapshot-corrupt", "snapshot manifest is unreadable");
  return parsed as SnapshotManifest;
}

export function verifySnapshot(dir: string): string[] {
  const manifest = readManifest(dir);
  const problems: string[] = [];
  for (const file of manifest.files) {
    const path = join(dir, "tree", file.rel);
    if (!existsSync(path)) problems.push(`${file.rel}: missing`);
    else if (statSync(path).size !== file.size || sha256(path) !== file.sha256) problems.push(`${file.rel}: content differs`);
  }
  return problems;
}

function moveAway(home: string, failed: string): void {
  for (const file of inventoryHome(home).files) {
    const target = join(failed, "tree", file.rel);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    renameSync(join(home, file.rel), target);
  }
}

export function restoreSnapshot(home: string, dir: string, failed: string): void {
  const problems = verifySnapshot(dir);
  if (problems.length > 0) throw new BackupError("snapshot-corrupt", `snapshot does not verify: ${problems.slice(0, 3).join("; ")}`);
  const manifest = readManifest(dir);
  try {
    moveAway(home, failed);
    for (const rel of manifest.dirs) mkdirSync(join(home, rel), { recursive: true, mode: 0o700 });
    for (const file of manifest.files) {
      const target = join(home, file.rel);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      const staged = `${target}.restore`;
      copyFileSync(join(dir, "tree", file.rel), staged);
      chmodSync(staged, file.mode);
      renameSync(staged, target);
    }
    for (const link of manifest.symlinks) if (!existsSync(join(home, link.rel))) symlinkSync(link.target, join(home, link.rel));
    fsyncPath(home);
  } catch (error) {
    throw new BackupError("restore-failed", error instanceof Error ? error.message : String(error));
  }
}

export function pruneSnapshots(home: string, keep: number, protectedIds: readonly string[]): string[] {
  const root = snapshotRoot(home);
  if (!existsSync(root)) return [];
  const complete = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.endsWith(".partial") && existsSync(join(root, entry.name, COMPLETE)))
    .map((entry) => ({ id: entry.name, at: readManifest(join(root, entry.name)).createdAt }))
    .sort((a, b) => b.at - a.at);
  const removable = complete.slice(keep).filter((entry) => !protectedIds.includes(entry.id));
  for (const entry of removable) rmSync(join(root, entry.id), { recursive: true, force: true });
  return removable.map((entry) => entry.id);
}

export function writeEvidenceNote(dir: string, text: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "NOTE.txt"), `${text}\n`, { mode: 0o600 });
}
