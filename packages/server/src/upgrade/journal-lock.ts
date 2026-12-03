import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { z } from "zod";
import { processLockDeps } from "../boot/home-lock.js";
import { checkedPath, validatedId } from "./path-safety.js";

const Owner = z.strictObject({
  pid: z.number().int().positive(),
  startId: z.string().min(1),
  token: z.string().uuid(),
  operation: z.string().min(1),
});

function identity(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 4096) throw new Error("unverifiable append lock");
  const owner = Owner.parse(JSON.parse(readFileSync(path, "utf8")));
  return { stat, owner };
}

function remove(path: string, expected: ReturnType<typeof identity>): void {
  const current = identity(path);
  if (
    current.stat.dev !== expected.stat.dev ||
    current.stat.ino !== expected.stat.ino ||
    JSON.stringify(current.owner) !== JSON.stringify(expected.owner)
  )
    throw new Error("append lock ownership changed");
  unlinkSync(path);
}

function openAppendLock(path: string): number {
  const deadline = performance.now() + 1000;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try {
      return openSync(path, "wx", 0o600);
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw error;
      Atomics.wait(wait, 0, 0, Math.min(10, remaining));
    }
  }
}

export function acquireAppendLock(dir: string): () => void {
  const path = checkedPath(dir, "append.lock");
  const owner = Owner.parse({
    pid: process.pid,
    startId: processLockDeps.startId(process.pid),
    token: randomUUID(),
    operation: validatedId(basename(dir)),
  });
  const fd = openAppendLock(path);
  const stat = fstatSync(fd);
  try {
    writeFileSync(fd, JSON.stringify(owner));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return () => remove(path, { stat, owner });
}

export function recoverStaleAppendLock(dir: string): boolean {
  const path = checkedPath(dir, "append.lock");
  let expected: ReturnType<typeof identity>;
  try {
    expected = identity(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
  if (expected.owner.operation !== validatedId(basename(dir))) throw new Error("append lock operation mismatch");
  if (!provablyDead(expected.owner.pid)) throw new Error("append lock process is live or unknown");
  remove(path, expected);
  return true;
}

function provablyDead(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ESRCH";
  }
}
