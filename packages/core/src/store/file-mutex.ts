import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  statfsSync,
} from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { isMainThread } from "node:worker_threads";

export interface MutexIo {
  sync: (fd: number) => void;
  close: (fd: number) => void;
  database: (path: string) => Database;
  closeDatabase: (raw: Database) => void;
  filesystemSupported: (path: string, platform?: NodeJS.Platform) => boolean;
  mainThread: () => boolean;
}

export const mutexIo: MutexIo = {
  sync: fsyncSync,
  close: closeSync,
  database: (path) => new Database(path, { readwrite: true, create: false, strict: true }),
  closeDatabase: (raw) => raw.close(true),
  filesystemSupported: localFilesystem,
  mainThread: () => isMainThread,
};

interface Held {
  fd: number | undefined;
  parentFd: number | undefined;
  raw: Database | undefined;
  file: BigIntStats | undefined;
  poisoned: boolean;
}

const held = new Map<string, Held>();
const APPLICATION_ID = 1095914328;
const MAX_SIZE = 1024 * 1024;

function same(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function regular(stat: BigIntStats): void {
  if (
    !stat.isFile() ||
    stat.nlink !== 1n ||
    stat.uid !== BigInt(process.getuid?.() ?? -1) ||
    (stat.mode & 0o777n) !== 0o600n ||
    stat.size > BigInt(MAX_SIZE)
  )
    throw new Error("mutex file must be a bounded private owned regular file");
}

function localFilesystem(path: string, platform = process.platform): boolean {
  switch (platform) {
    case "darwin":
      return spawnSync("/bin/df", ["-l", "-T", "apfs", path], { stdio: "ignore", timeout: 5000 }).status === 0;
    case "linux":
      return [0xef53, 0x794c7630, 0x01021994, 0x58465342, 0x9123683e].includes(statfsSync(path).type);
    default:
      return false;
  }
}

function parentOf(path: string, io: MutexIo): BigIntStats {
  if (!isAbsolute(path) || resolve(path) !== path || path.includes("\0") || realpathSync(dirname(path)) !== dirname(path))
    throw new Error("mutex path must have a canonical parent");
  const parent = lstatSync(dirname(path), { bigint: true });
  if (!parent.isDirectory() || parent.uid !== BigInt(process.getuid?.() ?? -1) || (parent.mode & 0o022n) !== 0n)
    throw new Error("mutex parent must be owned and not writable by others");
  if (!io.filesystemSupported(dirname(path))) throw new Error("mutex filesystem is unsupported");
  return parent;
}

function existing(path: string): BigIntStats | undefined {
  try {
    return lstatSync(path, { bigint: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

function sidecars(path: string): void {
  for (const suffix of ["-journal", "-wal", "-shm"]) {
    const stat = existing(`${path}${suffix}`);
    if (stat === undefined) continue;
    regular(stat);
    if (suffix !== "-journal") throw new Error("mutex must not use shared sidecars");
  }
}

function anchor(path: string): number {
  const prior = existing(path);
  if (prior !== undefined) regular(prior);
  const flags = constants.O_RDWR | constants.O_NOFOLLOW;
  try {
    return openSync(path, flags | constants.O_CREAT | constants.O_EXCL, 0o600);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    return openSync(path, flags);
  }
}

function header(fd: number, file: BigIntStats): void {
  if (file.size === 0n) return;
  const bytes = Buffer.alloc(100);
  if (
    readSync(fd, bytes, 0, 100, 0) !== 100 ||
    bytes.subarray(0, 16).toString() !== "SQLite format 3\0" ||
    bytes[18] !== 1 ||
    bytes[19] !== 1 ||
    bytes.readUInt32BE(68) !== APPLICATION_ID ||
    bytes.readUInt32BE(60) !== 1
  )
    throw new Error("mutex database has an unknown header");
}

function identity(raw: Database): void {
  const app = raw.query<{ application_id: number }, []>("PRAGMA application_id").get()?.application_id;
  const version = raw.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version;
  const pages = raw.query<{ page_count: number }, []>("PRAGMA page_count").get()?.page_count;
  const tables = raw.query("SELECT name FROM sqlite_master").all();
  if (app === 0 && version === 0 && pages !== undefined && pages <= 1 && tables.length === 0) {
    raw.run(`PRAGMA application_id = ${String(APPLICATION_ID)}`);
    raw.run("PRAGMA user_version = 1");
    raw.run("END TRANSACTION");
    raw.run("BEGIN EXCLUSIVE");
  } else if (app !== APPLICATION_ID || version !== 1 || tables.length !== 0) {
    throw new Error("mutex database has an unknown format");
  }
}

function lock(raw: Database): void {
  raw.run("PRAGMA busy_timeout = 0");
  raw.run("PRAGMA synchronous = FULL");
  raw.run("PRAGMA locking_mode = EXCLUSIVE");
  raw.run("BEGIN EXCLUSIVE");
  const mode = raw.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get()?.journal_mode;
  if (mode !== "delete") throw new Error("mutex requires delete journal mode");
  identity(raw);
}

function release(path: string, owner: Held, io: MutexIo): void {
  if (held.get(path) !== owner) return;
  if (owner.poisoned) throw new Error("mutex close ownership is uncertain until process exit");
  const current = existing(path);
  const changed = owner.file !== undefined && (current === undefined || !same(owner.file, current));
  try {
    if (owner.raw !== undefined) {
      io.closeDatabase(owner.raw);
      owner.raw = undefined;
    }
    if (owner.fd !== undefined) {
      io.close(owner.fd);
      owner.fd = undefined;
    }
    if (owner.parentFd !== undefined) {
      io.close(owner.parentFd);
      owner.parentFd = undefined;
    }
  } catch (error) {
    owner.poisoned = true;
    throw error;
  }
  held.delete(path);
  if (changed) throw new Error("mutex identity changed before close");
}

function acquire(path: string, io: MutexIo): () => void {
  if (!io.mainThread()) throw new Error("mutex requires the main runtime thread");
  if (held.has(path)) throw new Error("mutex is already held in this process");
  const parent = parentOf(path, io);
  const prior = existing(path);
  if (prior !== undefined && [...held.values()].some((entry) => entry.file !== undefined && same(entry.file, prior)))
    throw new Error("mutex inode is already held in this process");
  const owner: Held = { fd: undefined, parentFd: undefined, raw: undefined, file: undefined, poisoned: false };
  held.set(path, owner);
  try {
    owner.parentFd = openSync(dirname(path), constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    if (!same(parent, fstatSync(owner.parentFd, { bigint: true }))) throw new Error("mutex parent changed");
    owner.fd = anchor(path);
    const file = fstatSync(owner.fd, { bigint: true });
    owner.file = file;
    regular(file);
    header(owner.fd, file);
    sidecars(path);
    if (!same(file, lstatSync(path, { bigint: true }))) throw new Error("mutex file changed");
    owner.raw = io.database(path);
    lock(owner.raw);
    if (!same(file, lstatSync(path, { bigint: true })) || !same(parent, lstatSync(dirname(path), { bigint: true })))
      throw new Error("mutex identity changed");
    regular(fstatSync(owner.fd, { bigint: true }));
    io.sync(owner.fd);
    io.sync(owner.parentFd);
    return () => release(path, owner, io);
  } catch (error) {
    try {
      release(path, owner, io);
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], "mutex acquisition and close failed");
    }
    throw error;
  }
}

export function createFileMutex(io: MutexIo): (path: string) => () => void {
  return (path) => acquire(path, io);
}

export const acquireFileMutex = createFileMutex(mutexIo);
