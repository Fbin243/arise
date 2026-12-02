import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Store } from "@arise/core";
import { BackupError } from "./backup.js";
import { snapshotDir } from "./backup.js";
import { binaryStamp } from "./swap.js";
import { SwapError } from "./swap.js";
import { type CandidateMode, Crash, type Sim, createSim, dbSize } from "./test-support.js";
import { defaultFs, runWorker } from "./worker.js";
import type { WorkerFs } from "./worker-types.js";

const sims: Sim[] = [];
afterEach(() => {
  for (const old of sims.splice(0)) rmSync(old.root, { recursive: true, force: true });
});

function sim(drained = true): Sim {
  const s = createSim();
  sims.push(s);
  s.handoff(drained);
  return s;
}

function types(s: Sim): string[] {
  return s.journal.events().map((e) => e.type);
}

function binary(s: Sim): string {
  return readFileSync(s.plan.dest, "utf8");
}

describe("happy path", () => {
  test("drains, snapshots, swaps, validates, commits once and keeps the old binary copy", async () => {
    const s = sim();
    const original = dbSize(s);
    expect(await runWorker(s.plan, s.ports)).toBe("committed");
    expect(types(s)).toEqual([
      "inspected",
      "staged",
      "draining",
      "drained",
      "stopped",
      "backed-up",
      "swapped",
      "candidate-started",
      "validating",
      "committing",
      "committed",
    ]);
    expect(binary(s)).toBe("NEW");
    expect(s.state.spawned).toEqual(["NEW:op1"]);
    expect(s.state.commits).toBe(1);
    expect(s.state.phase).toBe("running");
    expect(readFileSync(s.plan.oldCopy, "utf8")).toBe("OLD");
    expect(existsSync(join(snapshotDir(s.home, "op1"), "COMPLETE"))).toBe(true);
    expect(dbSize(s)).toBe(original);
    expect(s.journal.projection()).toMatchObject({ outcome: "committed", error: null });
  });

  test("the swap only happens after the writer has exited and the snapshot is complete", async () => {
    const s = sim();
    const seen: string[] = [];
    const ports = {
      ...s.ports,
      checkpoint: (name: string) => {
        if (name === "backed-up")
          seen.push(
            `lock:${String(s.state.lock)} snap:${String(existsSync(join(snapshotDir(s.home, "op1"), "COMPLETE")))} bin:${binary(s)}`,
          );
        if (name === "swapped") seen.push(`bin:${binary(s)}`);
      },
    };
    await runWorker(s.plan, ports);
    expect(seen).toEqual(["lock:false snap:true bin:OLD", "bin:NEW"]);
  });
});

describe("crash at every checkpoint", () => {
  const checkpoints = ["stopped", "backed-up", "swapped", "candidate-started", "validating", "committing", "committed"];
  for (const point of checkpoints) {
    test(`a worker that dies right after ${point} resumes safely`, async () => {
      const s = sim();
      const original = dbSize(s);
      s.crashAt = point;
      const crashed = await runWorker(s.plan, s.ports).then(
        () => "finished",
        (error: unknown) => (error instanceof Crash ? "crashed" : "other"),
      );
      expect(crashed).toBe("crashed");
      const outcome = await runWorker(s.plan, s.fresh());
      expect(["committed", "rolled-back"]).toContain(outcome);
      expect(s.state.lock).toBe(true);
      expect(s.state.running).toBe(outcome === "committed" ? "NEW" : "OLD");
      expect(binary(s)).toBe(outcome === "committed" ? "NEW" : "OLD");
      expect(dbSize(s)).toBe(original);
      expect(s.state.phase).toBe("running");
      expect(types(s).filter((t) => t === "committed" || t === "rolled-back")).toHaveLength(1);
    });
  }

  test("a crash during rollback resumes without restoring twice or losing the failed evidence", async () => {
    const s = sim();
    s.modes.new = "exits";
    s.crashAt = "data-restored";
    await runWorker(s.plan, s.ports).catch(() => undefined);
    const failed = join(snapshotDir(s.home, "op1"), "failed", "tree", "arise.db");
    expect(readFileSync(failed, "utf8")).toBe("half migrated garbage");
    expect(await runWorker(s.plan, s.fresh())).toBe("rolled-back");
    expect(readFileSync(failed, "utf8")).toBe("half migrated garbage");
    expect(types(s).filter((t) => t === "data-restored")).toHaveLength(1);
    expect(binary(s)).toBe("OLD");
  });
});

describe("candidate failures roll back to the old binary and data", () => {
  const cases: [CandidateMode, string][] = [
    ["exits", "exited"],
    ["wrong-build", "wrong-build"],
    ["bad-integrity", "integrity"],
    ["new-problems", "new-problems"],
    ["wrong-schema", "wrong-schema"],
    ["wrong-proof", "wrong-process"],
    ["assets-missing", "assets"],
  ];
  for (const [mode, code] of cases) {
    test(`${mode} is rolled back (${code})`, async () => {
      const s = sim();
      const original = dbSize(s);
      s.modes.new = mode;
      expect(await runWorker(s.plan, s.ports)).toBe("rolled-back");
      expect(binary(s)).toBe("OLD");
      expect(dbSize(s)).toBe(original);
      expect(s.state.running).toBe("OLD");
      expect(s.state.phase).toBe("running");
      expect(s.journal.projection().last("rolling-back")?.["code"]).toBe(code);
      expect(types(s)).not.toContain("committed");
    });
  }

  test("a candidate that corrupted the database leaves it as evidence and the restored database opens", async () => {
    const s = sim();
    s.modes.new = "exits";
    await runWorker(s.plan, s.ports);
    expect(existsSync(join(s.home, "arise.db-wal"))).toBe(false);
    expect(new Store(join(s.home, "arise.db")).quests.all()).toEqual([]);
    const failed = join(snapshotDir(s.home, "op1"), "failed", "tree");
    expect(readFileSync(join(failed, "arise.db-wal"), "utf8")).toBe("candidate wal");
  });

  test("a hung candidate is stopped before anything is restored", async () => {
    const s = sim();
    s.modes.new = "assets-missing";
    const order: string[] = [];
    const ports = { ...s.ports, checkpoint: (name: string) => order.push(`${name}:${String(s.state.lock)}`) };
    await runWorker(s.plan, ports);
    const restored = order.indexOf("data-restored:false");
    expect(restored).toBeGreaterThan(order.indexOf("rolling-back:true"));
  });
});

describe("rollback that cannot complete fails closed", () => {
  test("a restored checkpoint does not grant current offline ownership against another writer", async () => {
    const s = sim();
    s.journal.append("data-restored");
    s.state.lock = true;
    const before = binary(s);
    expect(await runWorker(s.plan, s.ports)).toBe("recovery-required");
    expect(binary(s)).toBe(before);
    expect(types(s)).not.toContain("binary-restored");
    expect(s.journal.projection().error?.code).toBe("home-not-offline");
  });
  test("a released home lock alone is not proof that candidate child writers have stopped", async () => {
    const s = sim();
    s.modes.new = "exits";
    const ports = {
      ...s.ports,
      spawn: async (path: string, operation: string | null) => ({ ...(await s.ports.spawn(path, operation)), stopped: () => false }),
    };
    expect(await runWorker(s.plan, ports)).toBe("recovery-required");
    expect(types(s)).not.toContain("data-restored");
    expect(readFileSync(join(s.home, "arise.db"), "utf8")).toBe("half migrated garbage");
  });
  test("when the old version also fails its check, maintenance is kept and evidence stays", async () => {
    const s = sim();
    s.modes.new = "exits";
    s.modes.old = "wrong-build";
    expect(await runWorker(s.plan, s.ports)).toBe("recovery-required");
    expect(s.journal.projection().error?.code).toBe("wrong-build");
    expect(s.state.phase).toBe("maintenance");
    expect(existsSync(join(snapshotDir(s.home, "op1"), "failed", "tree", "arise.db"))).toBe(true);
    expect(existsSync(join(snapshotDir(s.home, "op1"), "COMPLETE"))).toBe(true);
    expect(s.state.spawned.filter((x) => x.startsWith("OLD"))).toHaveLength(1);
    expect(await runWorker(s.plan, s.fresh())).toBe("recovery-required");
    expect(s.state.spawned.filter((x) => x.startsWith("OLD"))).toHaveLength(1);
  });

  test("a restore failure is recovery-required and never loops", async () => {
    const s = sim();
    s.modes.new = "exits";
    const fs: WorkerFs = {
      ...defaultFs,
      restore: () => {
        throw new BackupError("restore-failed", "disk gone");
      },
    };
    expect(await runWorker(s.plan, s.ports, fs)).toBe("recovery-required");
    expect(s.journal.projection().error).toMatchObject({ code: "restore-failed", message: "disk gone" });
  });

  test("a candidate that cannot be stopped blocks the restore", async () => {
    const s = sim();
    s.modes.new = "assets-missing";
    const ports = { ...s.ports, spawn: s.ports.spawn };
    const spawnNew = ports.spawn;
    ports.spawn = async (binaryPath, operation) => {
      const child = await spawnNew(binaryPath, operation);
      return { ...child, kill: () => undefined };
    };
    ports.adopt = () => undefined;
    expect(await runWorker(s.plan, ports)).toBe("recovery-required");
    expect(s.journal.projection().error?.code).toBe("candidate-stuck");
    expect(types(s)).not.toContain("data-restored");
  });
});

describe("failures before the swap leave the old version running", () => {
  test("uncertain rename durability never starts a normal daemon against unknown state", async () => {
    const s = sim();
    const fs: WorkerFs = {
      ...defaultFs,
      swap: () => {
        throw new SwapError("swap-uncertain", "rename sync failed");
      },
    };
    expect(await runWorker(s.plan, s.ports, fs)).toBe("recovery-required");
    expect(s.state.spawned).toEqual([]);
    expect(types(s)).not.toContain("aborted");
    expect(existsSync(join(snapshotDir(s.home, "op1"), "COMPLETE"))).toBe(true);
  });
  test("a failed backup aborts, restarts the old daemon and never touches the binary", async () => {
    const s = sim();
    const fs: WorkerFs = {
      ...defaultFs,
      snapshot: () => {
        throw new BackupError("snapshot-failed", "ENOSPC");
      },
    };
    expect(await runWorker(s.plan, s.ports, fs)).toBe("aborted");
    expect(binary(s)).toBe("OLD");
    expect(s.state.spawned).toEqual(["OLD:normal"]);
    expect(s.journal.projection().error?.code).toBe("snapshot-failed");
    expect(types(s)).not.toContain("swapped");
  });

  test("a destination that changed since inspection aborts without swapping", async () => {
    const s = sim();
    writeFileSync(s.plan.dest, "OLD");
    writeFileSync(s.plan.dest, "OLD but replaced by something else");
    expect(binaryStamp(s.plan.dest)).not.toBe(s.plan.stamp);
    expect(await runWorker(s.plan, s.ports)).toBe("aborted");
    expect(s.journal.projection().error?.code).toBe("destination-changed");
    expect(readFileSync(s.plan.dest, "utf8")).toBe("OLD but replaced by something else");
    expect(existsSync(s.plan.candidate)).toBe(true);
  });

  test("a daemon that never releases the home after draining is recovery-required, with no snapshot taken", async () => {
    const s = sim();
    s.state.lock = true;
    expect(await runWorker({ ...s.plan, stopWaitMs: 400 }, s.ports)).toBe("recovery-required");
    expect(s.journal.projection().error?.code).toBe("stop-timeout");
    expect(existsSync(snapshotDir(s.home, "op1"))).toBe(false);
    expect(binary(s)).toBe("OLD");
  });

  test("a daemon that never finishes draining is left alone", async () => {
    const s = sim(false);
    expect(await runWorker({ ...s.plan, handoffMs: 400 }, s.ports)).toBe("aborted");
    expect(s.journal.projection().error?.code).toBe("handoff-timeout");
    expect(s.state.spawned).toEqual([]);
    expect(s.state.running).toBe("OLD");
  });

  test("a daemon that disappears before handing off is restarted as it was", async () => {
    const s = sim(false);
    s.state.lock = false;
    s.state.running = null;
    expect(await runWorker({ ...s.plan, handoffMs: 400 }, s.ports)).toBe("aborted");
    expect(s.journal.projection().error?.code).toBe("daemon-lost");
    expect(s.state.spawned).toEqual(["OLD:normal"]);
  });

  test("a daemon that aborts its own drain ends the operation without any action", async () => {
    const s = sim(false);
    s.journal.append("aborted", { code: "drain-timeout", message: "work did not finish" });
    expect(await runWorker(s.plan, s.ports)).toBe("aborted");
    expect(s.state.spawned).toEqual([]);
    expect(binary(s)).toBe("OLD");
  });
});

describe("the commit boundary", () => {
  test("old-daemon enable-work intent is durable and cannot cause a later data restore", async () => {
    const s = sim();
    s.modes.new = "exits";
    const ports = {
      ...s.ports,
      commit: async () => {
        const accepted = await s.ports.commit();
        writeFileSync(join(s.home, "old-accepted"), "preserve");
        throw new Crash(accepted ? "old-enable-work" : "unexpected");
      },
    };
    expect(await runWorker(s.plan, ports)).toBe("rolled-back");
    expect(types(s)).toContain("resuming");
    expect(readFileSync(join(s.home, "old-accepted"), "utf8")).toBe("preserve");
    expect(await runWorker(s.plan, s.fresh())).toBe("rolled-back");
    expect(types(s).filter((type) => type === "data-restored")).toHaveLength(1);
  });
  test("an unconfirmed commit fails closed without restoring potentially accepted work", async () => {
    const s = sim();
    const work = join(s.home, "accepted-work");
    const ports = {
      ...s.ports,
      commit: () => {
        s.state.phase = "running";
        writeFileSync(work, "new data");
        return Promise.reject(new Error("lost acknowledgement"));
      },
      readiness: () => (s.journal.projection().has("committing") ? Promise.resolve(undefined) : s.ports.readiness()),
    };
    expect(await runWorker(s.plan, ports)).toBe("recovery-required");
    expect(s.journal.projection().error?.code).toBe("commit-uncertain");
    expect(readFileSync(work, "utf8")).toBe("new data");
    expect(binary(s)).toBe("NEW");
    expect(s.state.holds).toBe(1);
    expect(types(s)).not.toContain("rolling-back");
  });

  test("commit rejection with an unreadable readiness response also preserves the candidate data", async () => {
    const s = sim();
    s.modes.new = "no-commit";
    const ports = {
      ...s.ports,
      readiness: () => (s.journal.projection().has("committing") ? Promise.reject(new Error("offline")) : s.ports.readiness()),
      hold: () => Promise.reject(new Error("offline")),
    };
    expect(await runWorker(s.plan, ports)).toBe("recovery-required");
    expect(types(s)).not.toContain("data-restored");
    expect(binary(s)).toBe("NEW");
    expect(s.journal.projection().error?.message).toContain("maintenance could not be confirmed");
  });

  test("an ambiguous commit that actually enabled work is treated as committed", async () => {
    const s = sim();
    const ports = {
      ...s.ports,
      commit: () => {
        s.state.phase = "running";
        return Promise.reject(new Error("socket hang up"));
      },
    };
    expect(await runWorker(s.plan, ports)).toBe("committed");
    expect(binary(s)).toBe("NEW");
  });

  test("after commit an unhealthy candidate is held in maintenance and never restored automatically", async () => {
    const s = sim();
    const original = dbSize(s);
    let ticks = 0;
    const ports = {
      ...s.ports,
      readiness: () => {
        const base = s.ports.readiness();
        if (s.journal.projection().has("committed")) {
          ticks += 1;
          if (ticks >= 2) return Promise.resolve(undefined);
        }
        return base;
      },
    };
    expect(await runWorker(s.plan, ports)).toBe("committed");
    expect(s.state.holds).toBe(1);
    expect(binary(s)).toBe("NEW");
    expect(dbSize(s)).toBe(original);
    expect(types(s)).not.toContain("rolling-back");
    expect(s.journal.projection().warnings[0]).toContain("held in maintenance");
  });

  test("older snapshots beyond the retention are pruned but the active one stays", async () => {
    const s = sim();
    let pruned = 0;
    const fs: WorkerFs = { ...defaultFs, prune: () => (pruned += 1) };
    await runWorker(s.plan, s.ports, fs);
    expect(pruned).toBe(1);
  });
});
