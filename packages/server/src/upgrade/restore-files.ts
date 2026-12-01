import { constants, copyFileSync, chmodSync, lstatSync, readlinkSync, renameSync, symlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { SnapshotManifest } from "./backup.js";
import { type DurabilityDeps, fsyncPath } from "./fsio.js";
import { checkedPath, ensureDirectory } from "./path-safety.js";
import { fileDigest, type RestoreLedger, restoreLedger, saveRestoreLedger } from "./restore-ledger.js";
import { type OwnedTree, createOwnedTree, ownedTree, removeOwnedTree } from "./safe-tree.js";

export interface RestoreDeps {
  checkpoint?: (phase: "moved-file" | "restored-file", rel: string) => void;
  io?: DurabilityDeps;
}

interface RestoreContext {
  home: string;
  failed: string;
  io: DurabilityDeps | undefined;
}

function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

function leaf(root: string, rel: string): string {
  const parent = dirname(rel);
  return join(parent === "." ? root : checkedPath(root, parent), basename(rel));
}

function matches(path: string, file: { sha256: string; size: number; mode: number }): boolean {
  const stat = lstatSync(path);
  return (
    stat.isFile() &&
    !stat.isSymbolicLink() &&
    stat.size === file.size &&
    (stat.mode & 0o777) === file.mode &&
    fileDigest(path) === file.sha256
  );
}

function stageSnapshot(dir: string, manifest: SnapshotManifest, io: DurabilityDeps | undefined): OwnedTree {
  const failed = checkedPath(dir, "failed");
  const previous = ownedTree(failed, ".restore-staging", "restore-stage", manifest.id);
  if (previous !== undefined) removeOwnedTree(previous);
  const tree = createOwnedTree(failed, ".restore-staging", "restore-stage", manifest.id);
  for (const [index, file] of manifest.files.entries()) {
    const target = checkedPath(join(failed, ".restore-staging"), String(index));
    copyFileSync(checkedPath(dir, `tree/${file.rel}`), target, constants.COPYFILE_EXCL);
    chmodSync(target, file.mode);
    if (!matches(target, file)) throw new Error("staged restore file differs from the snapshot");
    fsyncPath(target, io);
  }
  fsyncPath(join(failed, ".restore-staging"), io);
  return tree;
}

function preserveFile(home: string, failed: string, file: RestoreLedger["files"][number], io: DurabilityDeps | undefined): void {
  const source = checkedPath(home, file.rel);
  const parent = dirname(file.rel);
  ensureDirectory(failed, parent === "." ? "tree" : `tree/${parent}`);
  const target = checkedPath(failed, `tree/${file.rel}`);
  if (present(target)) {
    if (!matches(target, file) || present(source)) throw new Error("failed file evidence changed or source reappeared");
    fsyncPath(target, io);
    fsyncPath(dirname(source), io);
    fsyncPath(dirname(target), io);
    return;
  }
  if (!present(source) || !matches(source, file)) throw new Error("candidate source changed during restore");
  (io?.rename ?? renameSync)(source, target);
  fsyncPath(target, io);
  fsyncPath(dirname(source), io);
  fsyncPath(dirname(target), io);
}

function preserveLinks(home: string, failed: string, ledger: RestoreLedger, io: DurabilityDeps | undefined): void {
  for (const link of ledger.links) {
    const parent = dirname(link.rel);
    ensureDirectory(failed, parent === "." ? "tree" : `tree/${parent}`);
    const source = leaf(home, link.rel);
    const target = leaf(join(failed, "tree"), link.rel);
    if (present(target)) {
      if (!lstatSync(target).isSymbolicLink() || readlinkSync(target) !== link.target || present(source))
        throw new Error("failed link evidence changed");
      fsyncPath(dirname(source), io);
      fsyncPath(dirname(target), io);
    } else {
      if (!present(source) || !lstatSync(source).isSymbolicLink() || readlinkSync(source) !== link.target)
        throw new Error("candidate link changed");
      (io?.rename ?? renameSync)(source, target);
      fsyncPath(dirname(source), io);
      fsyncPath(dirname(target), io);
    }
  }
}

function verifyEvidence(failed: string, ledger: RestoreLedger): void {
  for (const file of ledger.files) {
    if (!matches(checkedPath(failed, `tree/${file.rel}`), file)) throw new Error("failed evidence no longer verifies");
  }
  for (const link of ledger.links) {
    const path = leaf(join(failed, "tree"), link.rel);
    if (!lstatSync(path).isSymbolicLink() || readlinkSync(path) !== link.target) throw new Error("failed link evidence no longer verifies");
  }
}

function restoreFile(context: RestoreContext, file: SnapshotManifest["files"][number], index: number): void {
  const { home, failed, io } = context;
  const parent = dirname(file.rel);
  if (parent !== ".") ensureDirectory(home, parent);
  const target = checkedPath(home, file.rel);
  if (present(target)) {
    if (!matches(target, file)) throw new Error("restored target changed; refusing to overwrite it");
  } else {
    const source = checkedPath(failed, `.restore-staging/${String(index)}`);
    if (!matches(source, file)) throw new Error("staged restore file no longer verifies");
    (io?.rename ?? renameSync)(source, target);
  }
  fsyncPath(target, io);
  fsyncPath(dirname(target), io);
}

function restoreLinks(home: string, links: SnapshotManifest["symlinks"], io: DurabilityDeps | undefined): void {
  for (const link of links) {
    const target = leaf(home, link.rel);
    if (present(target)) {
      if (!lstatSync(target).isSymbolicLink() || readlinkSync(target) !== link.target) throw new Error("restored link changed");
    } else {
      symlinkSync(link.target, target);
    }
    fsyncPath(dirname(target), io);
  }
}

function restoreFiles(home: string, failed: string, manifest: SnapshotManifest, deps: RestoreDeps): void {
  for (const rel of manifest.dirs) ensureDirectory(home, rel);
  for (const [index, file] of manifest.files.entries()) {
    restoreFile({ home, failed, io: deps.io }, file, index);
    deps.checkpoint?.("restored-file", file.rel);
  }
  restoreLinks(home, manifest.symlinks, deps.io);
  for (const rel of [...manifest.dirs].sort((a, b) => b.length - a.length)) fsyncPath(checkedPath(home, rel), deps.io);
  fsyncPath(home, deps.io);
}

export function restoreWithLedger(home: string, dir: string, manifest: SnapshotManifest, deps: RestoreDeps): void {
  const ledger = restoreLedger(home, dir, manifest, deps.io);
  const failed = checkedPath(dir, "failed");
  const staged = stageSnapshot(dir, manifest, deps.io);
  if (ledger.phase === "moving") {
    for (const file of ledger.files) {
      preserveFile(home, failed, file, deps.io);
      deps.checkpoint?.("moved-file", file.rel);
    }
    preserveLinks(home, failed, ledger, deps.io);
    ledger.phase = "restoring";
    saveRestoreLedger(failed, ledger, deps.io);
  }
  verifyEvidence(failed, ledger);
  restoreFiles(home, failed, manifest, deps);
  ledger.phase = "complete";
  saveRestoreLedger(failed, ledger, deps.io);
  removeOwnedTree(staged);
  fsyncPath(home, deps.io);
}
