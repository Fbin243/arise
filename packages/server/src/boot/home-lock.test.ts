import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ProcessObservation } from "@arise/sdk/process";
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

function seedGuard(dir: string, evidence: string | Buffer = JSON.stringify({ pid: 10, startId: "old" })): string {
  const path = homeLockPath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const guard = `${path}.guard`;
  writeFileSync(guard, evidence);
  return guard;
}

describe("home lock", () => {
  test("one coherent observation preserves unknown owners and detects death or reuse", () => {
    const dir = home();
    mkdirSync(dirname(homeLockPath(dir)), { recursive: true });
    const holder = { pid: 10, startId: "recorded" };
    writeFileSync(homeLockPath(dir), JSON.stringify(holder));
    let observation: ProcessObservation = { status: "unknown" };
    let queries = 0;
    const d: LockDeps = {
      alive: () => {
        throw new Error("duplicate liveness query");
      },
      startId: () => {
        throw new Error("duplicate identity query");
      },
      observe: () => {
        queries++;
        return observation;
      },
    };
    expect(liveHolder(dir, d)).toEqual(holder);
    expect(queries).toBe(1);
    observation = { status: "alive", identity: { pid: 10, startId: "recorded", groupId: 10 } };
    expect(liveHolder(dir, d)).toEqual(holder);
    observation = { status: "alive", identity: { pid: 10, startId: "reused", groupId: 10 } };
    expect(liveHolder(dir, d)).toBeUndefined();
    observation = { status: "dead" };
    expect(liveHolder(dir, d)).toBeUndefined();
    expect(queries).toBe(4);
    expect(JSON.parse(readFileSync(homeLockPath(dir), "utf8"))).toEqual(holder);
  });

  test("acquisition observes its own start identity only once", () => {
    let queries = 0;
    const dir = home();
    const acquired = acquireHomeLock(dir, 10, {
      alive: () => true,
      startId: () => {
        queries++;
        return "mine";
      },
    });
    expect(acquired.ok).toBe(true);
    expect("holder" in acquired ? acquired.holder : undefined).toEqual({ pid: 10, startId: "mine" });
    expect(queries).toBe(1);
    if (acquired.ok) {
      acquired.holder.startId = "changed";
      acquired.release();
    }
    expect(existsSync(homeLockPath(dir))).toBe(false);
  });

  test("legacy macOS start times cannot evict a live owner after identity normalization", () => {
    const dir = home();
    mkdirSync(dirname(homeLockPath(dir)), { recursive: true });
    const evidence = JSON.stringify({ pid: 10, startId: "Wed Dec  2 09:00:00 2026" });
    writeFileSync(homeLockPath(dir), evidence);
    const d = {
      ...deps({ 10: "utc:Wed Dec  2 02:00:00 2026", 11: "utc:Wed Dec  2 02:00:01 2026" }),
      sameStart: processLockDeps.sameStart,
    };
    expect(acquireHomeLock(dir, 11, d).ok).toBe(false);
    expect(liveHolder(dir, d)?.pid).toBe(10);
    expect(readFileSync(homeLockPath(dir), "utf8")).toBe(evidence);
    expect(acquireHomeLock(dir, 11, { ...d, gone: (pid) => pid === 10 }).ok).toBe(true);
  });

  test("normalized macOS identities still detect PID reuse and preserve matching live owners", () => {
    const dir = home();
    mkdirSync(dirname(homeLockPath(dir)), { recursive: true });
    writeFileSync(homeLockPath(dir), JSON.stringify({ pid: 10, startId: "utc:Wed Dec  2 02:00:00 2026" }));
    const d = {
      ...deps({ 10: "utc:Wed Dec  2 02:00:00 2026", 11: "utc:Wed Dec  2 02:00:01 2026" }),
      sameStart: processLockDeps.sameStart,
    };
    expect(liveHolder(dir, d)?.pid).toBe(10);
    expect(liveHolder(dir, { ...d, startId: () => "utc:Wed Dec  2 02:00:02 2026" })).toBeUndefined();
  });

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
    let contender: boolean | undefined;
    const first = acquireHomeLock(dir, 11, {
      ...table,
      gone: (pid) => {
        contender = acquireHomeLock(dir, 12, table).ok;
        return table.gone?.(pid) === true;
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

  test("a reused guard PID is stale only when the new start identity is known", () => {
    const dir = home();
    const guard = seedGuard(dir);
    const result = acquireHomeLock(dir, 11, deps({ 10: "reused", 11: "mine" }));
    expect(result.ok).toBe(true);
    expect(existsSync(guard)).toBe(false);
    if (result.ok) result.release();
  });

  test.each([
    { alive: true, start: "" },
    { alive: false, start: "different" },
  ])("uncertain owner probes cannot evict a well-formed guard (%j)", ({ alive, start }) => {
    const dir = home();
    const guard = seedGuard(dir);
    const evidence = readFileSync(guard, "utf8");
    const unknown: LockDeps = { alive: () => alive, startId: (pid) => (pid === 11 ? "mine" : start) };
    expect(acquireHomeLock(dir, 11, unknown)).toEqual({ ok: false, guard, conflict: { kind: "unverifiable" } });
    expect(readFileSync(guard, "utf8")).toBe(evidence);
    expect(existsSync(homeLockPath(dir))).toBe(false);
  });

  test("an empty start identity cannot be evicted even with a gone PID", () => {
    const dir = home();
    const evidence = JSON.stringify({ pid: 10, startId: "" });
    const guard = seedGuard(dir, evidence);
    expect(acquireHomeLock(dir, 11, deps({ 11: "mine" }))).toEqual({ ok: false, guard, conflict: { kind: "unverifiable" } });
    expect(readFileSync(guard, "utf8")).toBe(evidence);
  });

  test("an invalid UTF-8 record cannot be evicted even with a gone PID", () => {
    const dir = home();
    const evidence = Buffer.from('{"pid":10,"startId":"\xff"}', "latin1");
    const guard = seedGuard(dir, evidence);
    expect(acquireHomeLock(dir, 11, deps({ 11: "mine" }))).toEqual({ ok: false, guard, conflict: { kind: "unverifiable" } });
    expect(readFileSync(guard)).toEqual(evidence);
  });

  test("a different legacy ps identity is not proof that a live PID was reused", () => {
    const dir = home();
    const evidence = JSON.stringify({ pid: process.pid, startId: "Sat Dec  5 00:20:41 2026" });
    const guard = seedGuard(dir, evidence);
    expect(acquireHomeLock(dir, process.pid)).toEqual({ ok: false, guard, conflict: { kind: "unverifiable" } });
    expect(readFileSync(guard, "utf8")).toBe(evidence);
  });

  test("an acquirer with no start identity does not leave an unverifiable guard", () => {
    const dir = home();
    expect(() => acquireHomeLock(dir, 11, deps({}))).toThrow("cannot identify the acquiring process");
    expect(existsSync(`${homeLockPath(dir)}.guard`)).toBe(false);
  });

  test("a non-regular guard is preserved even if its target records a stale owner", () => {
    const dir = home();
    const guard = seedGuard(dir);
    const target = join(dir, "evidence");
    renameSync(guard, target);
    symlinkSync(target, guard);
    expect(acquireHomeLock(dir, 11, deps({ 11: "mine" }))).toEqual({ ok: false, guard, conflict: { kind: "unverifiable" } });
    expect(lstatSync(guard).isSymbolicLink()).toBe(true);
  });

  test.skipIf(process.getuid?.() === 0)("an unreadable guard is preserved", () => {
    const dir = home();
    const guard = seedGuard(dir);
    const evidence = readFileSync(guard, "utf8");
    chmodSync(guard, 0o000);
    try {
      expect(acquireHomeLock(dir, 11, deps({ 11: "mine" }))).toEqual({ ok: false, guard, conflict: { kind: "unverifiable" } });
    } finally {
      chmodSync(guard, 0o600);
    }
    expect(readFileSync(guard, "utf8")).toBe(evidence);
  });

  test.each(["replaced", "rewritten", "unproved"])("recovery preserves a guard %s during its second owner probe", (change) => {
    const dir = home();
    const guard = seedGuard(dir);
    const original = readFileSync(guard, "utf8");
    const replacement = JSON.stringify({ pid: 12, startId: "replacement" });
    let probes = 0;
    const result = acquireHomeLock(dir, 11, {
      ...deps({ 11: "mine", 12: "replacement" }),
      gone() {
        probes++;
        if (probes !== 2) return true;
        if (change === "replaced") {
          writeFileSync(`${guard}.replacement`, original);
          renameSync(`${guard}.replacement`, guard);
        }
        if (change === "rewritten") writeFileSync(guard, replacement);
        return change !== "unproved";
      },
    });
    expect(probes).toBe(2);
    expect(result.ok).toBe(false);
    expect(readFileSync(guard, "utf8")).toBe(change === "rewritten" ? replacement : original);
    expect(existsSync(homeLockPath(dir))).toBe(false);
  });

  test("concurrent processes observing the same stale guard elect one main lock owner", async () => {
    const dir = home();
    const guard = seedGuard(dir);
    const module = join(import.meta.dir, "home-lock.ts");
    const code = `
      import { acquireHomeLockWithin } from ${JSON.stringify(module)};
      import { existsSync, writeFileSync } from "node:fs";
      const [id, other] = process.argv.slice(1);
      let first = true;
      const result = await acquireHomeLockWithin(${JSON.stringify(dir)}, Number(id), 300, {
        alive: (pid) => pid !== 10,
        startId: String,
        gone(pid) {
          if (pid !== 10) return false;
          if (first) {
            first = false;
            writeFileSync(id, "");
            const deadline = Date.now() + 3000;
            while (!existsSync(other) && Date.now() < deadline) Bun.sleepSync(5);
            if (!existsSync(other)) process.exit(3);
          }
          return true;
        },
      });
      process.exit(result.ok ? 0 : 2);
    `;
    const children = [
      Bun.spawn([process.execPath, "-e", code, "11", "12"], { cwd: dir }),
      Bun.spawn([process.execPath, "-e", code, "12", "11"], { cwd: dir }),
    ];
    expect((await Promise.all(children.map((child) => child.exited))).sort()).toEqual([0, 2]);
    expect(existsSync(guard)).toBe(false);
    const owner = liveHolder(dir, deps({ 11: "11", 12: "12" }));
    expect([11, 12]).toContain(owner?.pid ?? 0);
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
