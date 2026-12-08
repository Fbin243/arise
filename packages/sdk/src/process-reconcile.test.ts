import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openProcessLedger } from "./process-ledger.js";
import type { ProcessObservation } from "./process-identity.js";
import { reconcileProcesses } from "./process-reconcile.js";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "arise-reconcile-"));
  const ledger = openProcessLedger(root);
  const entry = ledger.register({ pid: 101, startId: "owner", groupId: 100 }, { pid: 202, startId: "child", groupId: 202 });
  return { root, ledger, entry };
}

function probe(pid: number): ProcessObservation {
  if (pid === 101) return { status: "dead" };
  return { status: "alive", identity: { pid, startId: pid === 202 ? "child" : "self", groupId: pid } };
}

test("dry runs report owned leaks without changing ledger bytes or timestamps", async () => {
  const f = fixture();
  try {
    const path = join(f.root, `${f.entry.id}.json`);
    const before = { bytes: readFileSync(path, "utf8"), mtime: statSync(path).mtimeMs };
    const signals: string[] = [];
    const report = await reconcileProcesses(f.root, {
      now: f.entry.createdAt + 60_000,
      dryRun: true,
      probe,
      signal: (_, kind) => signals.push(kind),
    });
    expect(report.actions[0]?.result).toBe("would-stop");
    expect(signals).toEqual([]);
    expect({ bytes: readFileSync(path, "utf8"), mtime: statSync(path).mtimeMs }).toEqual(before);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("live, unknown, young, reused and same-group identities are never signaled", async () => {
  const f = fixture();
  try {
    const signals: string[] = [];
    const options = { now: f.entry.createdAt + 60_000, probe, signal: (_: number, kind: NodeJS.Signals) => signals.push(kind) };
    const cases: Array<{ result: "live-owner" | "unknown" | "identity-changed"; probe: (pid: number) => ProcessObservation }> = [
      { result: "live-owner", probe: (pid) => (pid === 101 ? { status: "alive", identity: f.entry.owner } : probe(pid)) },
      { result: "unknown", probe: () => ({ status: "unknown" }) },
      {
        result: "identity-changed",
        probe: (pid) => (pid === 202 ? { status: "alive", identity: { ...f.entry.process, startId: "reused" } } : probe(pid)),
      },
      {
        result: "unknown",
        probe: (pid) => (pid === process.pid ? { status: "alive", identity: { pid, startId: "self", groupId: 202 } } : probe(pid)),
      },
    ];
    for (const item of cases) {
      const report = await reconcileProcesses(f.root, { ...options, probe: item.probe });
      expect(report.actions[0]?.result).toBe(item.result);
    }
    expect((await reconcileProcesses(f.root, { ...options, now: f.entry.createdAt + 59_999 })).actions[0]?.result).toBe("grace");
    expect(signals).toEqual([]);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("revalidates both identities before escalation and waits two seconds", async () => {
  const f = fixture();
  try {
    const signals: string[] = [];
    let changed = false;
    const report = await reconcileProcesses(f.root, {
      now: f.entry.createdAt + 60_000,
      probe: (pid) => (changed && pid === 202 ? { status: "alive", identity: { ...f.entry.process, startId: "new" } } : probe(pid)),
      signal: (_, kind) => signals.push(kind),
      sleep: async (ms) => {
        expect(ms).toBe(2000);
        changed = true;
      },
    });
    expect(report.actions[0]?.result).toBe("identity-changed");
    expect(signals).toEqual(["SIGTERM"]);
    expect(f.ledger.read()).toEqual([f.entry]);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("caps destructive reconciliation and aborts all cleanup on corrupt ledgers", async () => {
  const f = fixture();
  try {
    for (let i = 0; i < 26; i++) f.ledger.register(f.entry.owner, f.entry.process);
    const signals: string[] = [];
    const options = {
      now: f.entry.createdAt + 120_000,
      probe,
      signal: (_: number, kind: NodeJS.Signals) => signals.push(kind),
      sleep: async () => undefined,
    };
    const report = await reconcileProcesses(f.root, options);
    expect(report.actions.filter((item) => item.result === "stopped")).toHaveLength(25);
    expect(report.actions.filter((item) => item.result === "capped")).toHaveLength(2);
    expect(signals.filter((kind) => kind === "SIGKILL")).toHaveLength(25);
    signals.length = 0;
    writeFileSync(join(f.root, "unknown"), "not a record");
    const failed = await reconcileProcesses(f.root, options);
    expect(failed.error).toContain("unknown");
    expect(signals).toEqual([]);
    expect(readdirSync(f.root)).toHaveLength(28);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("single-flight reconciliation refuses overlapping dry runs without signaling twice", async () => {
  const f = fixture();
  const waiting = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const signals: string[] = [];
  try {
    const pending = reconcileProcesses(f.root, {
      now: f.entry.createdAt + 60_000,
      probe,
      signal: (_, kind) => signals.push(kind),
      sleep: async () => {
        entered.resolve();
        await waiting.promise;
      },
    });
    await entered.promise;
    const overlap = await reconcileProcesses(f.root, { dryRun: true });
    expect(overlap.error).toContain("already running");
    expect(overlap.dryRun).toBe(true);
    expect(overlap.actions).toEqual([]);
    waiting.resolve();
    expect((await pending).actions[0]?.result).toBe("stopped");
    expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect((await reconcileProcesses(f.root, { dryRun: true, probe, now: f.entry.createdAt + 60_000 })).error).toBeUndefined();
  } finally {
    waiting.resolve();
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("dead records are removed only after the grace and never during dry runs", async () => {
  const f = fixture();
  try {
    const options = {
      now: f.entry.createdAt + 60_000,
      probe: (pid: number): ProcessObservation => (pid === 202 ? { status: "dead" } : probe(pid)),
      groupProbe: () => "empty" as const,
    };
    expect((await reconcileProcesses(f.root, { ...options, dryRun: true })).actions[0]?.result).toBe("removed");
    expect(f.ledger.read()).toEqual([f.entry]);
    expect((await reconcileProcesses(f.root, options)).actions[0]?.result).toBe("removed");
    expect(f.ledger.read()).toEqual([]);
    expect((await reconcileProcesses(join(f.root, "missing"))).error).toBeDefined();
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("escalation stops when the child exits and reports signal errors without deleting evidence", async () => {
  const f = fixture();
  try {
    let dead = false;
    const options = {
      now: f.entry.createdAt + 60_000,
      probe: (pid: number): ProcessObservation => (dead && pid === 202 ? { status: "dead" } : probe(pid)),
      groupProbe: () => "empty" as const,
      signal: () => undefined,
      sleep: async () => {
        dead = true;
      },
    };
    expect((await reconcileProcesses(f.root, options)).actions[0]?.result).toBe("removed");
    const next = f.ledger.register(f.entry.owner, f.entry.process);
    dead = false;
    const failed = await reconcileProcesses(f.root, {
      ...options,
      now: next.createdAt + 60_000,
      signal: () => {
        throw new Error("permission denied");
      },
    });
    expect(failed.error).toBe("permission denied");
    expect(f.ledger.read()).toEqual([next]);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("dead supervisors retain their records while the group exists or cannot be queried", async () => {
  const f = fixture();
  try {
    const signals: string[] = [];
    const options = {
      now: f.entry.createdAt + 60_000,
      probe: (): ProcessObservation => ({ status: "dead" }),
      signal: (_: number, kind: NodeJS.Signals) => signals.push(kind),
    };
    for (const state of ["present", "unknown"] as const) {
      expect((await reconcileProcesses(f.root, { ...options, groupProbe: () => state })).actions[0]?.result).toBe("unknown");
      expect(f.ledger.read()).toEqual([f.entry]);
    }
    let probes = 0;
    expect(
      (await reconcileProcesses(f.root, { ...options, groupProbe: () => (++probes < 3 ? "empty" : "present") })).actions[0]?.result,
    ).toBe("unknown");
    expect(signals).toEqual([]);
    expect(f.ledger.read()).toEqual([f.entry]);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
