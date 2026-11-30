import { accessSync, constants, copyFileSync, chmodSync, lstatSync, mkdirSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fsyncPath } from "./fsio.js";

export class SwapError extends Error {
  constructor(
    readonly code: "destination-changed" | "not-writable" | "cross-device" | "swap-failed",
    message: string,
  ) {
    super(message);
    this.name = "SwapError";
  }
}

export interface SwapDeps {
  rename: (from: string, to: string) => void;
}

const defaults: SwapDeps = { rename: (from, to) => renameSync(from, to) };

export function binaryStamp(path: string | null): string {
  if (path === null) return "none";
  try {
    const stat = statSync(path);
    return `${String(stat.size)}:${String(stat.mtimeMs)}:${String(stat.ino)}`;
  } catch {
    return "missing";
  }
}

export function stagingPaths(dest: string, id: string): { dir: string; candidate: string } {
  const dir = join(dirname(dest), `.arise-upgrade-${id}`);
  return { dir, candidate: join(dir, basename(dest)) };
}

export function verifyDestination(dest: string, expected: string): void {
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
  if (!sameDevice(dirname(dest), dirname(candidate))) throw new SwapError("cross-device", "the candidate is on another filesystem");
  try {
    deps.rename(candidate, dest);
    fsyncPath(dirname(dest));
  } catch (error) {
    const code = error instanceof Error && "code" in error && error.code === "EXDEV" ? "cross-device" : "swap-failed";
    throw new SwapError(code, error instanceof Error ? error.message : String(error));
  }
}

export function restoreBinary(dest: string, oldCopy: string, id: string): void {
  const dir = dirname(dest);
  const temp = join(dir, `.arise-restore-${id}`);
  try {
    copyFileSync(oldCopy, temp);
    chmodSync(temp, 0o755);
    renameSync(temp, dest);
    fsyncPath(dir);
  } catch (error) {
    rmSync(temp, { force: true });
    throw new SwapError("swap-failed", error instanceof Error ? error.message : String(error));
  }
}

export function keepOldCopy(dest: string, copyTo: string): void {
  mkdirSync(dirname(copyTo), { recursive: true, mode: 0o700 });
  copyFileSync(dest, copyTo);
  chmodSync(copyTo, 0o755);
}
