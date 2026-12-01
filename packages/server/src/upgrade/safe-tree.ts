import { lstatSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalRoot, checkedPath, rejectProtectedTarget, relativePath, validatedId } from "./path-safety.js";
import { fsyncPath } from "./fsio.js";

const MARKER = ".arise-upgrade-owner";

export interface OwnedTree {
  root: string;
  name: string;
  owner: string;
  dev: number;
  ino: number;
}

function ownerOf(scope: string, id: string): string {
  return `${validatedId(scope)}:${validatedId(id)}\n`;
}

export function createOwnedTree(root: string, name: string, scope: string, id: string): OwnedTree {
  const base = canonicalRoot(root);
  const path = checkedPath(base, relativePath(name));
  rejectProtectedTarget(path);
  const owner = ownerOf(scope, id);
  mkdirSync(path, { mode: 0o700 });
  writeFileSync(join(path, MARKER), owner, { flag: "wx", mode: 0o600 });
  fsyncPath(join(path, MARKER));
  fsyncPath(path);
  fsyncPath(base);
  const stat = lstatSync(path);
  return { root: base, name, owner, dev: stat.dev, ino: stat.ino };
}

export function ownedTree(root: string, name: string, scope: string, id: string): OwnedTree | undefined {
  const base = canonicalRoot(root);
  const path = checkedPath(base, name);
  rejectProtectedTarget(path);
  const owner = ownerOf(scope, id);
  try {
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("unsafe owned directory");
    const marker = checkedPath(path, MARKER);
    if (!lstatSync(marker).isFile() || readFileSync(marker, "utf8") !== owner) throw new Error("directory ownership mismatch");
    return { root: base, name, owner, dev: stat.dev, ino: stat.ino };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

function sameDirectory(path: string, dev: number, ino: number): void {
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.dev !== dev || stat.ino !== ino)
    throw new Error("cleanup directory identity changed");
}

function removeEntry(path: string): void {
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    unlinkSync(path);
    return;
  }
  sameDirectory(path, stat.dev, stat.ino);
  for (const name of readdirSync(path)) {
    sameDirectory(path, stat.dev, stat.ino);
    removeEntry(join(path, relativePath(name)));
  }
  sameDirectory(path, stat.dev, stat.ino);
  rmdirSync(path);
}

export function removeOwnedTree(tree: OwnedTree): void {
  const current = ownedTree(tree.root, tree.name, ...splitOwner(tree.owner));
  if (current === undefined) return;
  const path = checkedPath(tree.root, tree.name);
  sameDirectory(path, tree.dev, tree.ino);
  removeEntry(path);
}

function splitOwner(owner: string): [string, string] {
  const [scope, id] = owner.trim().split(":");
  if (scope === undefined || id === undefined) throw new Error("invalid ownership");
  return [scope, id];
}
