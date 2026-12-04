import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";

export class UnsafePathError extends Error {
  constructor(path: string) {
    super(`unsafe path: ${path}`);
    this.name = "UnsafePathError";
  }
}

const FORBIDDEN_SEGMENTS = new Set(["", ".", "..", ".git"]);

export function normalizeRelative(path: string): string {
  if (isAbsolute(path) || path.includes("\0") || path.includes("\\")) throw new UnsafePathError(path);
  const trimmed = path.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
  if (trimmed === "" || trimmed === ".") return "";
  const parts = trimmed.split("/");
  if (parts.some((part) => FORBIDDEN_SEGMENTS.has(part))) throw new UnsafePathError(path);
  return parts.join("/");
}

function nearestExisting(path: string): string {
  let current = path;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) return current;
    current = parent;
  }
  return current;
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export async function resolveInside(dir: string, path: string): Promise<{ rel: string; abs: string }> {
  const rel = normalizeRelative(path);
  const abs = join(dir, rel);
  const root = await realpath(dir);
  const real = await realpath(nearestExisting(abs));
  if (!inside(root, real)) throw new UnsafePathError(path);
  return { rel, abs };
}

export function requireFile(rel: string, path: string): string {
  if (rel === "") throw new UnsafePathError(path);
  return rel;
}
