import { existsSync, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fsyncPath } from "./fsio.js";

export function validatedId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(id)) throw new Error("unsafe operation id");
  return id;
}

export function absolutePath(path: string): string {
  if (path.includes("\0") || !isAbsolute(path) || resolve(path) !== path) throw new Error("unsafe absolute path");
  return path;
}

export function canonicalRoot(path: string): string {
  absolutePath(path);
  if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory()) throw new Error("unsafe directory root");
  const canonical = realpathSync(path);
  const first = path.split("/")[1];
  if (first !== undefined && first !== "") {
    const top = `/${first}`;
    if (join(realpathSync(top), relative(top, path)) !== canonical) throw new Error("symlink in directory root");
  }
  return canonical;
}

export function relativePath(path: string): string {
  if (path === "" || path.includes("\\") || path.includes("\0") || isAbsolute(path)) throw new Error("unsafe relative path");
  if (path.split("/").some((part) => part === "" || part === "." || part === "..")) throw new Error("unsafe relative path");
  return path;
}

export function checkedPath(root: string, rel: string): string {
  const base = canonicalRoot(root);
  const parts = relativePath(rel).split("/");
  let path = base;
  for (const part of parts) {
    path = join(path, part);
    try {
      if (lstatSync(path).isSymbolicLink()) throw new Error("symlink in scoped path");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
  }
  return path;
}

export function ensureDirectory(root: string, rel: string): string {
  let path = canonicalRoot(root);
  for (const part of relativePath(rel).split("/")) {
    const next = checkedPath(path, part);
    if (!existsSync(next)) {
      mkdirSync(next, { mode: 0o700 });
      fsyncPath(path);
    }
    if (!lstatSync(next).isDirectory()) throw new Error("scoped path is not a directory");
    path = next;
  }
  return path;
}

export function rejectProtectedTarget(path: string): void {
  absolutePath(path);
  const protectedPaths = ["/", realpathSync(process.cwd()), realpathSync(homedir())];
  for (const protectedPath of protectedPaths) {
    const rel = relative(path, protectedPath);
    if (rel === "" || (rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel))) throw new Error("protected cleanup target");
  }
  if (dirname(path) === path) throw new Error("protected cleanup target");
}
