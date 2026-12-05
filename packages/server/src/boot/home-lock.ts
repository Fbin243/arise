import { existsSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { inspectGuard, type LockHolder, removeStaleGuard, sameInode } from "./home-guard.js";

export interface LockDeps {
  alive(pid: number): boolean;
  startId(pid: number): string;
  gone?(pid: number): boolean;
  comparableGuardIds?(recorded: string, current: string): boolean;
}

type GuardConflict = { kind: "live"; pid: number } | { kind: "unverifiable" } | { kind: "stale"; cause?: unknown };

interface GuardBlocked {
  ok: false;
  guard: string;
  conflict: GuardConflict;
}

export type Acquired = { ok: true; release(): void } | { ok: false; holder: LockHolder } | GuardBlocked;

const HolderSchema = z.strictObject({ pid: z.number().int().positive(), startId: z.string() });

export function homeLockPath(home: string): string {
  return join(home, "state", "home.lock");
}

function processStartId(pid: number): string {
  try {
    const stat = readFileSync(`/proc/${String(pid)}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? "";
  } catch {
    return psStartId(pid);
  }
}

function psStartId(pid: number): string {
  try {
    const result = Bun.spawnSync(["/bin/ps", "-o", "lstart=", "-p", String(pid)], { stdout: "pipe", stderr: "ignore" });
    return result.exitCode === 0 ? result.stdout.toString().trim() : "";
  } catch {
    return "";
  }
}

export const processLockDeps: LockDeps = {
  alive(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error instanceof Error && "code" in error && error.code === "EPERM";
    }
  },
  startId: processStartId,
  comparableGuardIds(recorded, current) {
    return process.platform === "linux" && /^\d+$/.test(recorded) && /^\d+$/.test(current);
  },
  gone(pid) {
    try {
      process.kill(pid, 0);
      return false;
    } catch (error) {
      return error instanceof Error && "code" in error && error.code === "ESRCH";
    }
  },
};

function readHolder(path: string): LockHolder | undefined {
  try {
    const parsed = HolderSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function live(holder: LockHolder, deps: LockDeps): boolean {
  if (holder.startId === "") return true;
  if (deps.gone?.(holder.pid) === true) return false;
  if (!deps.alive(holder.pid)) return true;
  const current = deps.startId(holder.pid);
  return current === "" || current === holder.startId;
}

function create(path: string, holder: LockHolder): boolean {
  try {
    writeFileSync(path, JSON.stringify(holder), { flag: "wx", mode: 0o600 });
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") return false;
    throw error;
  }
}

export function liveHolder(home: string, deps: LockDeps = processLockDeps): LockHolder | undefined {
  const holder = readHolder(homeLockPath(home));
  if (holder === undefined) return existsSync(homeLockPath(home)) ? { pid: 0, startId: "" } : undefined;
  return live(holder, deps) ? holder : undefined;
}

export function verifiedGuardStartId(holder: LockHolder, deps: LockDeps = processLockDeps): string {
  const current = deps.startId(holder.pid);
  if (current !== holder.startId && deps.comparableGuardIds?.(holder.startId, current) === false) return "";
  return current;
}

function guardOwner(holder: LockHolder, deps: LockDeps): GuardConflict {
  if (deps.gone?.(holder.pid) === true) return { kind: "stale" };
  if (!deps.alive(holder.pid)) return { kind: "unverifiable" };
  const current = verifiedGuardStartId(holder, deps);
  if (current === "") return { kind: "unverifiable" };
  return current === holder.startId ? { kind: "live", pid: holder.pid } : { kind: "stale" };
}

function createGuard(guard: string, me: LockHolder, deps: LockDeps): GuardBlocked | undefined {
  if (create(guard, me)) return undefined;
  const prior = inspectGuard(guard);
  if (prior.kind === "record") {
    const conflict = guardOwner(prior.holder, deps);
    if (conflict.kind !== "stale") return { ok: false, guard, conflict };
    try {
      if (!removeStaleGuard(guard, prior, (holder) => guardOwner(holder, deps).kind === "stale")) {
        return { ok: false, guard, conflict: { kind: "unverifiable" } };
      }
    } catch (cause) {
      return { ok: false, guard, conflict: { kind: "stale", cause } };
    }
  } else if (prior.kind === "unverifiable") {
    return { ok: false, guard, conflict: { kind: "unverifiable" } };
  }
  if (create(guard, me)) return undefined;
  const current = inspectGuard(guard);
  const conflict = current.kind === "record" ? guardOwner(current.holder, deps) : { kind: "unverifiable" as const };
  return { ok: false, guard, conflict };
}

export function acquireHomeLock(home: string, pid: number, deps: LockDeps = processLockDeps): Acquired {
  const path = homeLockPath(home);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const guard = `${path}.guard`;
  const me = { pid, startId: deps.startId(pid) || deps.startId(pid) };
  if (me.startId === "") throw new Error("cannot identify the acquiring process");
  const blocked = createGuard(guard, me, deps);
  if (blocked !== undefined) return blocked;
  const owner = lstatSync(guard, { bigint: true });
  try {
    return acquireGuarded(path, me, deps);
  } finally {
    const current = lstatSync(guard, { bigint: true, throwIfNoEntry: false });
    if (current?.isFile() && sameInode(current, owner)) unlinkSync(guard);
  }
}

function acquireGuarded(path: string, me: LockHolder, deps: LockDeps): Acquired {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (create(path, me)) {
      return {
        ok: true,
        release() {
          const holder = readHolder(path);
          if (holder?.pid === me.pid && holder.startId === me.startId) unlinkSync(path);
        },
      };
    }
    const holder = readHolder(path);
    if (holder === undefined || live(holder, deps)) return { ok: false, holder: holder ?? { pid: 0, startId: "" } };
    try {
      unlinkSync(path);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
  }
  const holder = readHolder(path);
  return { ok: false, holder: holder ?? { pid: 0, startId: "" } };
}

export async function acquireHomeLockWithin(
  home: string,
  pid: number,
  waitMs: number,
  deps: LockDeps = processLockDeps,
): Promise<Acquired> {
  const deadline = Date.now() + waitMs;
  let result = acquireHomeLock(home, pid, deps);
  while (!result.ok && Date.now() < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    result = acquireHomeLock(home, pid, deps);
  }
  return result;
}
