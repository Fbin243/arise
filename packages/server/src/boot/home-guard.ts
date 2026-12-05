import { acquireFileMutex } from "@arise/core";
import { type BigIntStats, closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";

export interface LockHolder {
  pid: number;
  startId: string;
}

interface GuardRecord {
  kind: "record";
  file: BigIntStats;
  bytes: Buffer;
  holder: LockHolder;
}

type GuardSnapshot = GuardRecord | { kind: "missing" | "unverifiable" };

const GuardOwner = z.strictObject({
  pid: z.number().int().positive().max(0x7fff_ffff),
  startId: z.string().refine((value) => value.trim().length > 0),
});
const guardEncoding = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function sameInode(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function sameFile(left: BigIntStats, right: BigIntStats): boolean {
  return sameInode(left, right) && left.size === right.size && left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs;
}

function readGuard(path: string, file: BigIntStats): Buffer | undefined {
  if (!file.isFile() || file.size > 4096n) return undefined;
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!sameFile(file, fstatSync(fd, { bigint: true }))) return undefined;
    const bytes = Buffer.alloc(Number(file.size));
    if (readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length) return undefined;
    const current = lstatSync(path, { bigint: true });
    return sameFile(file, current) ? bytes : undefined;
  } finally {
    closeSync(fd);
  }
}

export function inspectGuard(path: string): GuardSnapshot {
  try {
    const file = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (file === undefined) return { kind: "missing" };
    const bytes = readGuard(path, file);
    if (bytes !== undefined) {
      const parsed = GuardOwner.safeParse(JSON.parse(guardEncoding.decode(bytes)));
      if (parsed.success) return { kind: "record", file, bytes, holder: parsed.data };
    }
  } catch {
    return { kind: "unverifiable" };
  }
  return { kind: "unverifiable" };
}

function sameGuard(expected: GuardRecord, current: GuardSnapshot): current is GuardRecord {
  return current.kind === "record" && sameFile(expected.file, current.file) && expected.bytes.equals(current.bytes);
}

export function removeStaleGuard(path: string, expected: GuardRecord, proveStopped: (holder: LockHolder) => boolean): boolean {
  const guard = join(realpathSync(dirname(path)), basename(path));
  const release = acquireFileMutex(`${guard}.sqlite`);
  try {
    const current = inspectGuard(guard);
    if (!sameGuard(expected, current) || !proveStopped(current.holder) || !sameGuard(current, inspectGuard(guard))) return false;
    unlinkSync(guard);
    return true;
  } finally {
    release();
  }
}
