import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { ProcessIdentity } from "./process-identity.js";

const identity = z
  .object({
    pid: z.number().int().min(2),
    startId: z.string().min(1).max(128),
    groupId: z.number().int().min(1),
  })
  .strict();

const record = z
  .object({
    version: z.literal(1),
    id: z.uuid(),
    createdAt: z.number().int().nonnegative(),
    owner: identity,
    process: identity,
  })
  .strict();

export interface ProcessRecord {
  version: 1;
  id: string;
  createdAt: number;
  owner: ProcessIdentity;
  process: ProcessIdentity;
}

export interface ProcessLedger {
  root: string;
  register(owner: ProcessIdentity, child: ProcessIdentity): ProcessRecord;
  read(): ProcessRecord[];
  remove(entry: ProcessRecord): void;
}

function privateStat(path: string, directory: boolean): void {
  const stat = lstatSync(path);
  const kind = directory ? stat.isDirectory() : stat.isFile();
  const mode = directory ? 0o700 : 0o600;
  if (!kind || stat.isSymbolicLink() || (stat.mode & 0o777) !== mode || stat.uid !== process.getuid?.())
    throw new Error("unsafe ownership ledger permissions or type");
}

function withDirectory(root: string, operation: () => void): void {
  privateStat(root, true);
  const fd = openSync(root, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    operation();
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function load(root: string, name: string): ProcessRecord {
  if (!/^[0-9a-f-]{36}\.json$/.test(name)) throw new Error("unknown ownership ledger entry");
  const path = join(root, name);
  privateStat(path, false);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 4096 || stat.nlink > 1 || stat.uid !== process.getuid?.() || (stat.mode & 0o777) !== 0o600)
      throw new Error("unsafe ownership ledger entry");
    const value: unknown = JSON.parse(readFileSync(fd, "utf8"));
    const parsed = record.parse(value);
    if (name !== `${parsed.id}.json` || parsed.process.pid !== parsed.process.groupId)
      throw new Error("ownership ledger identity mismatch");
    return parsed;
  } finally {
    closeSync(fd);
  }
}

export function publishProcessRecord(root: string, entry: ProcessRecord, write: (fd: number, data: string) => void = writeFileSync): void {
  record.parse(entry);
  if (entry.process.pid !== entry.process.groupId) throw new Error("owned process must lead its group");
  withDirectory(root, () => {
    const pending = join(root, `.${entry.id}.pending`);
    const fd = openSync(pending, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    let published = false;
    try {
      try {
        write(fd, JSON.stringify(entry));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(pending, join(root, `${entry.id}.json`));
      published = true;
    } finally {
      if (!published) unlinkSync(pending);
    }
  });
}

function register(root: string, owner: ProcessIdentity, child: ProcessIdentity): ProcessRecord {
  const entry = record.parse({ version: 1, id: randomUUID(), createdAt: Date.now(), owner, process: child });
  publishProcessRecord(root, entry);
  return entry;
}

function missing(error: unknown): boolean {
  return error instanceof Error && Reflect.get(error, "code") === "ENOENT";
}

function readEntry(root: string, name: string): ProcessRecord[] {
  try {
    if (/^\.[0-9a-f-]{36}\.pending$/.test(name)) {
      privateStat(join(root, name), false);
      return [];
    }
    return [load(root, name)];
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

function remove(root: string, entry: ProcessRecord): void {
  const name = `${record.parse(entry).id}.json`;
  try {
    const current = load(root, name);
    if (JSON.stringify(current) !== JSON.stringify(entry)) throw new Error("ownership ledger entry changed");
    withDirectory(root, () => unlinkSync(join(root, name)));
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

export function openProcessLedger(path: string, create = false): ProcessLedger {
  if (create) mkdirSync(path, { recursive: true, mode: 0o700 });
  privateStat(path, true);
  const root = realpathSync(path);
  const directory = lstatSync(root);
  const check = (): void => {
    privateStat(path, true);
    const current = lstatSync(root);
    if (realpathSync(path) !== root || current.dev !== directory.dev || current.ino !== directory.ino)
      throw new Error("ownership ledger directory changed");
  };
  return {
    root,
    register: (owner, child) => {
      check();
      return register(root, owner, child);
    },
    read: () => {
      check();
      return readdirSync(root).flatMap((name) => readEntry(root, name));
    },
    remove: (entry) => {
      check();
      remove(root, entry);
    },
  };
}
