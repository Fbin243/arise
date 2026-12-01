import {
  accessSync,
  constants,
  copyFileSync,
  chmodSync,
  lstatSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  statSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { type DurabilityDeps, fsyncPath } from "./fsio.js";
import { absolutePath, canonicalRoot, checkedPath, ensureDirectory, validatedId } from "./path-safety.js";
import { ownedTree, removeOwnedTree } from "./safe-tree.js";

export class SwapError extends Error {
  constructor(
    readonly code: "destination-changed" | "not-writable" | "cross-device" | "swap-failed" | "swap-uncertain",
    message: string,
  ) {
    super(message);
    this.name = "SwapError";
  }
}

export interface SwapDeps {
  rename: (from: string, to: string) => void;
  sync?: (path: string) => void;
}

const defaults: SwapDeps = { rename: (from, to) => renameSync(from, to) };

export function binaryStamp(path: string | null): string {
  if (path === null) return "none";
  try {
    const stat = statSync(path);
    const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
    return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.uid, stat.mode, digest].join(":");
  } catch {
    return "missing";
  }
}

export function stagingPaths(dest: string, id: string): { dir: string; candidate: string } {
  absolutePath(dest);
  const root = canonicalRoot(dirname(dest));
  const dir = checkedPath(root, `.arise-upgrade-${validatedId(id)}`);
  return { dir, candidate: join(dir, basename(dest)) };
}

export function cleanupStaging(dest: string, id: string): void {
  const { dir } = stagingPaths(dest, id);
  const tree = ownedTree(dirname(dir), basename(dir), "stage", id);
  if (tree !== undefined) removeOwnedTree(tree);
}

export function verifyDestination(dest: string, expected: string): void {
  absolutePath(dest);
  if (lstatSync(dest).isSymbolicLink() || realpathSync(dest) !== dest)
    throw new SwapError("destination-changed", "the installed binary is now a symlink");
  if (binaryStamp(dest) !== expected) throw new SwapError("destination-changed", "the installed binary changed since it was inspected");
  try {
    accessSync(dirname(dest), constants.W_OK);
  } catch {
    throw new SwapError("not-writable", "the install directory is no longer writable");
  }
}

export function sameDevice(a: string, b: string): boolean {
  return statSync(a).dev === statSync(b).dev;
}

export function swapIn(dest: string, candidate: string, expected: string, deps: SwapDeps = defaults): void {
  verifyDestination(dest, expected);
  absolutePath(candidate);
  checkedPath("/", candidate.slice(1));
  const id = basename(dirname(candidate)).replace(/^\.arise-upgrade-/, "");
  if (candidate !== stagingPaths(dest, id).candidate || !lstatSync(candidate).isFile())
    throw new SwapError("destination-changed", "candidate is not bound to the installation");
  if (!sameDevice(dirname(dest), dirname(candidate))) throw new SwapError("cross-device", "the candidate is on another filesystem");
  let moved = false;
  try {
    deps.rename(candidate, dest);
    moved = true;
    (deps.sync ?? fsyncPath)(dirname(dest));
  } catch (error) {
    if (moved) throw new SwapError("swap-uncertain", "binary rename completed but its durable sync could not be confirmed");
    const code = error instanceof Error && "code" in error && error.code === "EXDEV" ? "cross-device" : "swap-failed";
    throw new SwapError(code, error instanceof Error ? error.message : String(error));
  }
}

export function restoreBinary(dest: string, oldCopy: string, id: string, deps: DurabilityDeps = {}): void {
  absolutePath(dest);
  const dir = canonicalRoot(dirname(dest));
  checkedPath(dir, basename(dest));
  const temp = checkedPath(dir, `.arise-restore-${validatedId(id)}`);
  let created = false;
  try {
    absolutePath(oldCopy);
    checkedPath("/", oldCopy.slice(1));
    copyFileSync(oldCopy, temp, constants.COPYFILE_EXCL);
    created = true;
    chmodSync(temp, 0o755);
    fsyncPath(temp, deps);
    (deps.rename ?? renameSync)(temp, dest);
    created = false;
    fsyncPath(dir, deps);
  } catch (error) {
    if (created) unlinkSync(temp);
    throw new SwapError("swap-failed", error instanceof Error ? error.message : String(error));
  }
}

export function keepOldCopy(dest: string, copyTo: string): void {
  absolutePath(dest);
  absolutePath(copyTo);
  checkedPath("/", dest.slice(1));
  ensureDirectory("/", dirname(copyTo).slice(1));
  checkedPath("/", copyTo.slice(1));
  copyFileSync(dest, copyTo, constants.COPYFILE_EXCL);
  chmodSync(copyTo, 0o755);
  fsyncPath(copyTo);
  fsyncPath(dirname(copyTo));
}
