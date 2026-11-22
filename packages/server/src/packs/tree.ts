import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

export class PackError extends Error {}

export interface TreeFile {
  path: string;
  executable: boolean;
  size: number;
  sha256: string;
}

const SKIP = new Set([".git"]);
const MAX_FILES = 5000;
const MAX_BYTES = 100 * 1024 * 1024;

function describeFile(root: string, full: string, budget: { files: number; bytes: number }): TreeFile {
  const stat = lstatSync(full);
  const path = relative(root, full).split(sep).join("/");
  if (stat.isSymbolicLink()) throw new PackError(`${path}: symbolic links are not allowed in a pack`);
  if (!stat.isFile()) throw new PackError(`${path}: only regular files are allowed in a pack`);
  if (/[\n\r\0]/.test(path)) throw new PackError(`${JSON.stringify(path)}: unsupported file name`);
  budget.files += 1;
  budget.bytes += stat.size;
  if (budget.files > MAX_FILES || budget.bytes > MAX_BYTES) throw new PackError("pack is too large");
  const sha256 = createHash("sha256").update(readFileSync(full)).digest("hex");
  return { path, executable: (stat.mode & 0o111) !== 0, size: stat.size, sha256 };
}

function walk(root: string, dir: string, budget: { files: number; bytes: number }, out: TreeFile[]): void {
  for (const name of readdirSync(dir).sort()) {
    if (dir === root && SKIP.has(name)) continue;
    const full = join(dir, name);
    const stat = lstatSync(full);
    if (stat.isDirectory() && !stat.isSymbolicLink()) walk(root, full, budget, out);
    else out.push(describeFile(root, full, budget));
  }
}

export function listTree(root: string): TreeFile[] {
  const files: TreeFile[] = [];
  walk(root, root, { files: 0, bytes: 0 }, files);
  return files.sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
}

export function hashFiles(files: readonly TreeFile[]): string {
  const sum = createHash("sha256");
  for (const file of files) sum.update(`${file.path}\0${file.executable ? "x" : "-"}\0${file.sha256}\n`);
  return `sha256:${sum.digest("hex")}`;
}

export function hashTree(root: string): string {
  return hashFiles(listTree(root));
}

export function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const file of listTree(from)) {
    const target = join(to, ...file.path.split("/"));
    mkdirSync(join(target, ".."), { recursive: true });
    copyFileSync(join(from, ...file.path.split("/")), target);
    chmodSync(target, file.executable ? 0o755 : 0o644);
  }
}

export function insideDir(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== "" && !rel.startsWith("..") && !rel.includes(`..${sep}`) && !/^[A-Za-z]:/.test(rel) && !rel.startsWith(sep);
}

export function cleanSubdir(subdir: string): string {
  const parts = subdir.split("/").filter((part) => part !== "" && part !== ".");
  if (subdir.startsWith("/") || parts.some((part) => part === ".." || part.includes("\0") || part.includes("\\"))) {
    throw new PackError(`invalid subdirectory ${JSON.stringify(subdir)}`);
  }
  return parts.join("/");
}
