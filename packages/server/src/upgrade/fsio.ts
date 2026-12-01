import { closeSync, constants, fsyncSync, mkdirSync, openSync, renameSync, writeSync } from "node:fs";
import { dirname } from "node:path";

export interface DurabilityDeps {
  sync?: (fd: number, path: string) => void;
  rename?: (from: string, to: string) => void;
}

function syncFile(fd: number, path: string, deps: DurabilityDeps): void {
  if (deps.sync === undefined) fsyncSync(fd);
  else deps.sync(fd, path);
}

export function fsyncPath(path: string, deps: DurabilityDeps = {}): void {
  const fd = openSync(path, "r");
  try {
    syncFile(fd, path, deps);
  } finally {
    closeSync(fd);
  }
}

export function appendDurable(path: string, text: string, deps: DurabilityDeps = {}): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
  try {
    writeSync(fd, text);
    syncFile(fd, path, deps);
  } finally {
    closeSync(fd);
  }
  fsyncPath(dirname(path), deps);
}

export function writeAtomic(path: string, data: string | Uint8Array, mode = 0o600, deps: DurabilityDeps = {}): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.tmp-${String(process.pid)}`;
  const fd = openSync(temp, "wx", mode);
  try {
    if (typeof data === "string") writeSync(fd, data);
    else writeSync(fd, data);
    syncFile(fd, temp, deps);
  } finally {
    closeSync(fd);
  }
  (deps.rename ?? renameSync)(temp, path);
  fsyncPath(dirname(path), deps);
}
