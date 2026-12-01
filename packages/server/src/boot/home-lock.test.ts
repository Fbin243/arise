import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type LockDeps, acquireHomeLock, acquireHomeLockWithin, homeLockPath, liveHolder, processLockDeps } from "./home-lock.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), "arise-lock-"));
  dirs.push(dir);
  return dir;
}

function deps(table: Record<number, string>): LockDeps {
  return { alive: (pid) => pid in table, startId: (pid) => table[pid] ?? "", gone: (pid) => !(pid in table) };
}

describe("home lock", () => {
  test("unknown liveness or unavailable live start identity cannot evict existing ownership", () => {
    const dir = home();
    mkdirSync(dirname(homeLockPath(dir)), { recursive: true });
    const evidence = JSON.stringify({ pid: 10, startId: "recorded" });
    writeFileSync(homeLockPath(dir), evidence);
    for (const alive of [true, false]) {
      const unknown: LockDeps = { alive: () => alive, gone: () => false, startId: (pid) => (pid === 11 ? "mine" : "") };
      expect(acquireHomeLock(dir, 11, unknown).ok).toBe(false);
      expect(liveHolder(dir, unknown)?.pid).toBe(10);
      expect(readFileSync(homeLockPath(dir), "utf8")).toBe(evidence);
    }
  });
  test("only one live process owns a home", () => {
    const dir = home();
    const d = deps({ 10: "a", 11: "b" });
    const first = acquireHomeLock(dir, 10, d);
    expect(first.ok).toBe(true);
    expect(acquireHomeLock(dir, 11, d)).toEqual({ ok: false, holder: { pid: 10, startId: "a" } });
    expect(liveHolder(dir, d)).toEqual({ pid: 10, startId: "a" });
    if (first.ok) first.release();
    expect(existsSync(homeLockPath(dir))).toBe(false);
    expect(acquireHomeLock(dir, 11, d).ok).toBe(true);
  });

  test("a dead holder is replaced by process identity, not by file age", () => {
    const dir = home();
    mkdirSync(dirname(homeLockPath(dir)), { recursive: true });
    writeFileSync(homeLockPath(dir), JSON.stringify({ pid: 10, startId: "old" }));
    expect(acquireHomeLock(dir, 11, deps({ 11: "b" })).ok).toBe(true);
    expect(JSON.parse(readFileSync(homeLockPath(dir), "utf8"))).toEqual({ pid: 11, startId: "b" });
  });

  test("a reused pid with a different start identity does not hold the lock", () => {
    const dir = home();
    mkdirSync(dirname(homeLockPath(dir)), { recursive: true });
    writeFileSync(homeLockPath(dir), JSON.stringify({ pid: 10, startId: "old-start" }));
    const d = deps({ 10: "new-start", 11: "b" });
    expect(liveHolder(dir, d)).toBeUndefined();
    expect(acquireHomeLock(dir, 11, d).ok).toBe(true);
  });

  test("a corrupt lock file is preserved as unverifiable ownership", () => {
    const dir = home();
    mkdirSync(dirname(homeLockPath(dir)), { recursive: true });
    writeFileSync(homeLockPath(dir), "garbage");
    expect(acquireHomeLock(dir, 12, deps({ 12: "c" })).ok).toBe(false);
    expect(readFileSync(homeLockPath(dir), "utf8")).toBe("garbage");
  });

  test("release never removes another owner's lock", () => {
    const dir = home();
    const d = deps({ 10: "a", 11: "b" });
    const first = acquireHomeLock(dir, 10, d);
    writeFileSync(homeLockPath(dir), JSON.stringify({ pid: 11, startId: "b" }));
    if (first.ok) first.release();
    expect(existsSync(homeLockPath(dir))).toBe(true);
  });

  test("racing starters see exactly one winner", () => {
    const dir = home();
    const d = deps({ 1: "a", 2: "b", 3: "c" });
    const results = [1, 2, 3].map((pid) => acquireHomeLock(dir, pid, d));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  test("stale-owner replacement is serialized against a contender entering the critical section", () => {
    const dir = home();
    mkdirSync(dirname(homeLockPath(dir)), { recursive: true });
    writeFileSync(homeLockPath(dir), JSON.stringify({ pid: 10, startId: "dead" }));
    const table = deps({ 11: "first", 12: "second" });
    let calls = 0;
    let contender: boolean | undefined;
    const first = acquireHomeLock(dir, 11, {
      ...table,
      startId: (pid) => {
        calls++;
        if (calls === 2) contender = acquireHomeLock(dir, 12, table).ok;
        return table.startId(pid);
      },
    });
    expect(first.ok).toBe(true);
    expect(contender).toBe(false);
    expect(liveHolder(dir, table)?.pid).toBe(11);
    if (first.ok) first.release();
  });

  test("an orphaned acquisition guard is not removed or stolen by age", () => {
    const dir = home();
    mkdirSync(dirname(homeLockPath(dir)), { recursive: true });
    const guard = `${homeLockPath(dir)}.guard`;
    writeFileSync(guard, "orphan evidence");
    expect(acquireHomeLock(dir, 11, deps({ 11: "live" })).ok).toBe(false);
    expect(readFileSync(guard, "utf8")).toBe("orphan evidence");
    expect(existsSync(homeLockPath(dir))).toBe(false);
  });

  test("waiting acquires once the holder has gone", async () => {
    const dir = home();
    const table: Record<number, string> = { 10: "a", 11: "b" };
    const d = deps(table);
    acquireHomeLock(dir, 10, d);
    setTimeout(() => {
      delete table[10];
    }, 100);
    expect((await acquireHomeLockWithin(dir, 11, 2000, d)).ok).toBe(true);
    expect((await acquireHomeLockWithin(home(), 12, 0, deps({ 12: "x" }))).ok).toBe(true);
  });

  test("waiting gives up when the holder stays alive", async () => {
    const dir = home();
    const d = deps({ 10: "a", 11: "b" });
    acquireHomeLock(dir, 10, d);
    expect((await acquireHomeLockWithin(dir, 11, 120, d)).ok).toBe(false);
  });

  test("the real process table recognises this process", () => {
    expect(processLockDeps.alive(process.pid)).toBe(true);
    expect(processLockDeps.alive(2 ** 22 + 12345)).toBe(false);
    expect(processLockDeps.startId(process.pid)).not.toBe("");
    const dir = home();
    const mine = acquireHomeLock(dir, process.pid);
    expect(liveHolder(dir)?.pid).toBe(process.pid);
    if (mine.ok) mine.release();
  });
});
