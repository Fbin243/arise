import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pidFilePath } from "./env.js";

export function writePidFile(home: string, pid: number, parentPid: number | undefined): void {
  const path = pidFilePath(home);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const lines = parentPid === undefined ? [String(pid)] : [String(pid), String(parentPid)];
  writeFileSync(path, `${lines.join("\n")}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

function ownerOf(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8").split("\n")[0];
  } catch {
    return undefined;
  }
}

export function removePidFile(home: string, pid: number): void {
  const path = pidFilePath(home);
  if (ownerOf(path) === String(pid)) rmSync(path, { force: true });
}
