import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { processLockDeps } from "../boot/home-lock.js";
import type { Plan } from "./worker-types.js";
import { acquireRecoveryGuard, recoverStaleTransaction } from "./recovery-lock.js";

const Owner = z.strictObject({ pid: z.number().int().positive(), startId: z.string().min(1), token: z.string(), operation: z.string() });

function readOwner(path: string): z.infer<typeof Owner> | undefined {
  try {
    if (!lstatSync(path).isFile()) return undefined;
    const parsed = Owner.safeParse(JSON.parse(readFileSync(path, "utf8")));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function acquire(path: string, operation: string): () => void {
  const parent = dirname(path);
  if (realpathSync(parent) !== parent) throw new Error("transaction lock parent must be canonical");
  const owner = { pid: process.pid, startId: processLockDeps.startId(process.pid), token: randomUUID(), operation };
  Owner.parse(owner);
  const fd = openSync(path, "wx", 0o600);
  try {
    writeFileSync(fd, JSON.stringify(owner));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return () => {
    const current = readOwner(path);
    if (current?.token === owner.token && current.pid === owner.pid && current.startId === owner.startId) unlinkSync(path);
  };
}

export function transactionLockPath(home: string): string {
  return join(home, "state", "upgrade.lock");
}

export function workerOwnsTransaction(home: string, operation: string): boolean {
  const holder = readOwner(transactionLockPath(home));
  return (
    holder !== undefined &&
    holder.operation === operation &&
    processLockDeps.alive(holder.pid) &&
    processLockDeps.startId(holder.pid) === holder.startId
  );
}

function acquirePair(plan: Plan): () => void {
  const home = acquire(transactionLockPath(plan.home), plan.id);
  try {
    const installation = acquire(join(dirname(plan.dest), ".arise-upgrade.lock"), plan.id);
    return () => {
      withGuards(plan, () => {
        installation();
        home();
      });
    };
  } catch (error) {
    home();
    throw error;
  }
}

function withGuards<T>(plan: Plan, work: () => T, recover = false): T {
  mkdirSync(join(plan.home, "state"), { recursive: true, mode: 0o700 });
  const homePath = transactionLockPath(plan.home);
  const installPath = join(dirname(plan.dest), ".arise-upgrade.lock");
  const releaseHome = acquireRecoveryGuard(`${homePath}.gate`, plan.id, recover);
  try {
    const releaseInstallation = acquireRecoveryGuard(`${installPath}.gate`, plan.id, recover);
    try {
      return work();
    } finally {
      releaseInstallation();
    }
  } finally {
    releaseHome();
  }
}

export function acquireTransaction(plan: Plan): () => void {
  return withGuards(plan, () => acquirePair(plan));
}

export function acquireRecoveryTransaction(plan: Plan, prepare: () => void): () => void {
  return withGuards(
    plan,
    () => {
      recoverStaleTransaction(transactionLockPath(plan.home), plan.id);
      recoverStaleTransaction(join(dirname(plan.dest), ".arise-upgrade.lock"), plan.id);
      prepare();
      return acquirePair(plan);
    },
    true,
  );
}
