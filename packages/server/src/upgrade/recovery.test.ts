import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync, fsyncSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { homedir } from "node:os";
import { acquireFileMutex, Store } from "@arise/core";
import { acquireHomeLock, homeLockPath, processLockDeps } from "../boot/home-lock.js";
import { createSnapshot, restoreSnapshot, snapshotDir } from "./backup.js";
import { journalDir } from "./journal.js";
import { readPlan, writePlan } from "./plan.js";
import { recoverUpgrade } from "./recovery.js";
import { recoverHomeAcquisition } from "./recovery-home.js";
import { recoverStaleTransaction } from "./recovery-lock.js";
import { type OwnedTree, ownedTree, removeOwnedTree } from "./safe-tree.js";
import { swapIn } from "./swap.js";
import { createSim } from "./test-support.js";
import { acquireTransaction, transactionLockPath } from "./transaction-lock.js";
import { defaultFs } from "./worker.js";
import { recoveryMain } from "./recovery-main.js";
import { FailureIo } from "./failure-fixtures/io.js";

const trees: OwnedTree[] = [];
afterEach(() => {
  for (const tree of trees.splice(0)) removeOwnedTree(tree);
});

function fixture() {
  const sim = createSim({ windowMs: 0 });
  writeFileSync(join(sim.root, ".arise-upgrade-owner"), "recovery-test:fixture\n", { flag: "wx", mode: 0o600 });
  const tree = ownedTree(dirname(sim.root), basename(sim.root), "recovery-test", "fixture");
  if (tree === undefined) throw new Error("fixture ownership is missing");
  trees.push(tree);
  sim.handoff();
  writePlan(sim.plan);
  return sim;
}

function backedUp(sim: ReturnType<typeof fixture>) {
  sim.journal.append("stopped");
  createSnapshot(sim.home, sim.plan.id);
  sim.journal.append("backed-up");
}

function swapped(sim: ReturnType<typeof fixture>) {
  backedUp(sim);
  swapIn(sim.plan.dest, sim.plan.candidate, sim.plan.stamp);
  sim.journal.append("swapped");
}

function stale(sim: ReturnType<typeof fixture>) {
  const owner = { pid: 2 ** 22 + 12345, startId: "dead-start", token: randomUUID(), operation: sim.plan.id };
  writeFileSync(transactionLockPath(sim.home), JSON.stringify(owner));
  writeFileSync(join(dirname(sim.plan.dest), ".arise-upgrade.lock"), JSON.stringify(owner));
  writeFileSync(join(journalDir(sim.home, sim.plan.id), "append.lock"), JSON.stringify(owner));
  writeFileSync(`${homeLockPath(sim.home)}.guard`, JSON.stringify({ pid: owner.pid, startId: owner.startId }));
}

describe("offline pre-commit recovery", () => {
  test("rejects committed recovery before requiring a credential", async () => {
    const sim = fixture();
    swapped(sim);
    sim.journal.append("committing");
    await expect(recoveryMain([sim.plan.id], { ARISE_HOME: sim.home })).rejects.toThrow(
      "commit may have enabled work; offline recovery will not restore data",
    );
    expect(sim.state.spawned).toEqual([]);
    expect(readFileSync(sim.plan.dest, "utf8")).toBe("NEW");
  });

  test("reclaims only proven dead ownership, preserves locks during restore, and boots the verified old binary", async () => {
    const sim = fixture();
    swapped(sim);
    writeFileSync(join(sim.home, "arise.db"), "candidate data");
    writeFileSync(join(sim.home, "arise.db-wal"), "candidate WAL");
    sim.journal.append("recovery-required", { code: "worker-lost", message: "fixture crash" });
    stale(sim);
    const nonce = sim.plan.nonce;
    expect(await recoverUpgrade(sim.plan, sim.ports)).toBe("rolled-back");
    expect(sim.plan.nonce).not.toBe(nonce);
    expect(readPlan(join(journalDir(sim.home, sim.plan.id), "plan.json")).nonce).toBe(sim.plan.nonce);
    expect(readFileSync(sim.plan.dest, "utf8")).toBe("OLD");
    expect(readFileSync(join(snapshotDir(sim.home, sim.plan.id), "failed", "tree", "arise.db"), "utf8")).toBe("candidate data");
    expect(existsSync(transactionLockPath(sim.home))).toBe(false);
    expect(existsSync(homeLockPath(sim.home))).toBe(false);
    expect(sim.state.spawned).toEqual(["OLD:op1"]);
    const store = new Store(join(sim.home, "arise.db"));
    try {
      expect(store.quests.all()).toEqual([]);
    } finally {
      store.close();
    }
  });

  test("a pre-swap crash restarts unchanged old state without restoring home data", async () => {
    const sim = fixture();
    const marker = join(sim.home, "keep-new");
    writeFileSync(marker, "preserve");
    expect(await recoverUpgrade(sim.plan, sim.ports)).toBe("aborted");
    expect(readFileSync(marker, "utf8")).toBe("preserve");
    expect(sim.state.spawned).toEqual(["OLD:normal"]);
    expect(existsSync(snapshotDir(sim.home, sim.plan.id))).toBe(false);
  });

  test("commit intent is irreversible even when the daemon and worker are gone", async () => {
    const sim = fixture();
    swapped(sim);
    sim.journal.append("committing");
    sim.journal.append("recovery-required", { code: "commit-uncertain", message: "lost acknowledgement" });
    const marker = join(sim.home, "accepted-work");
    writeFileSync(marker, "new data");
    const nonce = sim.plan.nonce;
    await expect(recoverUpgrade(sim.plan, sim.ports)).rejects.toThrow("commit may have enabled work");
    expect(readFileSync(marker, "utf8")).toBe("new data");
    expect(readFileSync(sim.plan.dest, "utf8")).toBe("NEW");
    expect(sim.plan.nonce).toBe(nonce);
    expect(sim.state.spawned).toEqual([]);
  });

  test("unverifiable transaction gates are preserved even during explicit recovery", async () => {
    const sim = fixture();
    const gate = `${transactionLockPath(sim.home)}.gate`;
    const evidence = JSON.stringify({ pid: 2 ** 22 + 12345, startId: "", token: randomUUID(), operation: sim.plan.id });
    writeFileSync(gate, evidence, { mode: 0o600 });
    const nonce = sim.plan.nonce;
    await expect(recoverUpgrade(sim.plan, sim.ports)).rejects.toThrow();
    expect(() => acquireTransaction(sim.plan)).toThrow();
    expect(readFileSync(gate, "utf8")).toBe(evidence);
    expect(sim.plan.nonce).toBe(nonce);
    expect(sim.state.spawned).toEqual([]);
  });

  test("live transaction ownership, active daemon or orphan writers are never taken over", async () => {
    const sim = fixture();
    swapped(sim);
    const release = acquireTransaction(sim.plan);
    try {
      await expect(recoverUpgrade(sim.plan, sim.ports)).rejects.toThrow();
    } finally {
      release();
    }
    const home = acquireHomeLock(sim.home, process.pid);
    try {
      await expect(recoverUpgrade(sim.plan, sim.ports)).rejects.toThrow("daemon must be offline");
    } finally {
      if (home.ok) home.release();
    }
    sim.journal.append("candidate-started", { pid: 321, startId: "known" });
    const ports = {
      ...sim.ports,
      adopt: () => ({
        pid: 321,
        alive: () => false,
        stopped: () => false,
        kill: () => {
          throw new Error("must not signal orphan");
        },
      }),
    };
    await expect(recoverUpgrade(sim.plan, ports)).rejects.toThrow("group is not confirmed stopped");
    expect(readFileSync(sim.plan.dest, "utf8")).toBe("NEW");
  });

  test("unknown old-copy content and interrupted evidence refuse mutation", async () => {
    const sim = fixture();
    swapped(sim);
    writeFileSync(sim.plan.oldCopy, "tampered");
    await expect(recoverUpgrade(sim.plan, sim.ports)).rejects.toThrow("preserved old executable");
    expect(readFileSync(sim.plan.dest, "utf8")).toBe("NEW");
  });

  test("a fully restored data checkpoint resumes without losing failed evidence", async () => {
    const sim = fixture();
    swapped(sim);
    writeFileSync(join(sim.home, "arise.db-wal"), "candidate WAL evidence");
    sim.journal.append("rolling-back");
    const failed = defaultFs.restore(sim.plan);
    sim.journal.append("data-restored", { failed });
    writeFileSync(sim.plan.dest, "changed destination");
    expect(await recoverUpgrade(sim.plan, sim.ports)).toBe("rolled-back");
    expect(readFileSync(join(failed, "tree", "arise.db-wal"), "utf8")).toBe("candidate WAL evidence");
    expect(readFileSync(sim.plan.dest, "utf8")).toBe("OLD");
    expect(sim.journal.events().filter((event) => event.type === "data-restored")).toHaveLength(1);
  });

  test("a complete but unacknowledged restore is proven by inventory rather than overwritten", async () => {
    const sim = fixture();
    swapped(sim);
    const failed = defaultFs.restore(sim.plan);
    const evidence = join(failed, "tree", "config.yaml");
    const original = readFileSync(evidence, "utf8");
    expect(await recoverUpgrade(sim.plan, sim.ports)).toBe("rolled-back");
    expect(readFileSync(evidence, "utf8")).toBe(original);
    expect(sim.journal.projection().last("data-restored")?.["resumed"]).toBe(true);
  });

  test("a matching home after failed restore sync must replay durability and revalidate ledger evidence", async () => {
    const sim = fixture();
    swapped(sim);
    const dir = snapshotDir(sim.home, sim.plan.id);
    const failed = join(dir, "failed");
    expect(() =>
      restoreSnapshot(sim.home, dir, failed, {
        io: {
          sync(fd, path) {
            const ledger = join(failed, "restore-ledger.json");
            if (path === sim.home && JSON.parse(readFileSync(ledger, "utf8")).phase === "complete") {
              throw new Error("injected final home sync failure");
            }
            fsyncSync(fd);
          },
        },
      }),
    ).toThrow("injected final home sync failure");
    const io = new FailureIo(sim.root);
    const fs = {
      ...defaultFs,
      restore(plan: typeof sim.plan) {
        restoreSnapshot(plan.home, snapshotDir(plan.home, plan.id), failed, { io: io.deps });
        return failed;
      },
    };
    expect(await recoverUpgrade(sim.plan, sim.ports, fs)).toBe("rolled-back");
    expect(io.trace.some((event) => event.startsWith("sync:home/"))).toBe(true);
    expect(readFileSync(join(failed, "tree", "config.yaml"), "utf8")).toBe("configVersion: 1\n");
  });

  test("matching restored home never bypasses changed failed evidence before restore acknowledgement", async () => {
    const sim = fixture();
    swapped(sim);
    const failed = defaultFs.restore(sim.plan);
    const evidence = join(failed, "tree", "config.yaml");
    writeFileSync(evidence, "unknown changed failed evidence");
    await expect(recoverUpgrade(sim.plan, sim.ports)).rejects.toThrow("evidence no longer verifies");
    expect(readFileSync(evidence, "utf8")).toBe("unknown changed failed evidence");
    expect(sim.state.spawned).toEqual([]);
    expect(sim.journal.projection().has("data-restored")).toBe(false);
  });

  test("a partial restore with unmatched files preserves failed evidence and refuses to infer completion", async () => {
    const sim = fixture();
    swapped(sim);
    const failed = defaultFs.restore(sim.plan);
    writeFileSync(join(sim.home, "config.yaml"), "partial wrong state");
    const original = readFileSync(join(failed, "tree", "config.yaml"), "utf8");
    await expect(recoverUpgrade(sim.plan, sim.ports)).rejects.toThrow("refusing to overwrite");
    expect(readFileSync(join(failed, "tree", "config.yaml"), "utf8")).toBe(original);
    expect(readFileSync(join(sim.home, "config.yaml"), "utf8")).toBe("partial wrong state");
    expect(sim.state.spawned).toEqual([]);
  });

  test("snapshot manifests exclude all live ownership files from backup and restore", () => {
    const sim = fixture();
    const release = acquireTransaction(sim.plan);
    const home = acquireHomeLock(sim.home, process.pid);
    try {
      const snapshot = createSnapshot(sim.home, sim.plan.id);
      expect(snapshot.manifest.files.some((file) => file.rel.includes("upgrade.lock") || file.rel.includes("home.lock"))).toBe(false);
      expect(existsSync(transactionLockPath(sim.home))).toBe(true);
      expect(existsSync(homeLockPath(sim.home))).toBe(true);
    } finally {
      if (home.ok) home.release();
      release();
    }
  });

  test("protected home and ancestor targets are refused before ownership writes", async () => {
    const sim = fixture();
    for (const home of [process.cwd(), homedir(), dirname(process.cwd()), "/"]) {
      await expect(recoverUpgrade({ ...sim.plan, home }, sim.ports)).rejects.toThrow("protected");
    }
    expect(sim.state.spawned).toEqual([]);
  });
});

test("internal recovery entry requires explicit home and a fixed operation id, never a client path", async () => {
  const sim = fixture();
  await expect(recoveryMain([], {})).rejects.toThrow("explicit ARISE_HOME");
  await expect(recoveryMain([sim.plan.id], {})).rejects.toThrow("explicit ARISE_HOME");
  await expect(recoveryMain(["../outside"], { ARISE_HOME: sim.home })).rejects.toThrow("unsafe");
  sim.journal.append("committing");
  await expect(recoveryMain([sim.plan.id], { ARISE_HOME: sim.home, ARISE_API_TOKEN: "tok" })).rejects.toThrow(
    "commit may have enabled work",
  );
});

test("explicit recovery preserves live and unverifiable acquisition/transaction locks", () => {
  const sim = fixture();
  const guard = `${homeLockPath(sim.home)}.guard`;
  const live = JSON.stringify({ pid: process.pid, startId: processLockDeps.startId(process.pid) });
  writeFileSync(guard, live);
  expect(() => recoverHomeAcquisition(sim.home)).toThrow();
  expect(readFileSync(guard, "utf8")).toBe(live);
  const uncertain = JSON.stringify({ pid: process.pid, startId: "Sat Dec  5 00:20:41 2026" });
  writeFileSync(guard, uncertain);
  expect(() => recoverHomeAcquisition(sim.home)).toThrow("owner is live or cannot be identified");
  expect(readFileSync(guard, "utf8")).toBe(uncertain);
  writeFileSync(guard, "unknown evidence");
  expect(() => recoverHomeAcquisition(sim.home)).toThrow("cannot verify ownership of the home acquisition guard");
  expect(readFileSync(guard, "utf8")).toBe("unknown evidence");
  const lock = transactionLockPath(sim.home);
  writeFileSync(lock, "unknown evidence");
  expect(() => recoverStaleTransaction(lock, sim.plan.id)).toThrow();
  expect(readFileSync(lock, "utf8")).toBe("unknown evidence");
  expect(() => recoverStaleTransaction(join(sim.home, "config.yaml"), sim.plan.id)).toThrow("unexpected");
});

test("explicit recovery and daemon startup serialize stale guard removal on the same mutex", () => {
  const sim = fixture();
  stale(sim);
  const guard = `${homeLockPath(sim.home)}.guard`;
  const evidence = readFileSync(guard, "utf8");
  const mutex = join(realpathSync(dirname(guard)), `${basename(guard)}.sqlite`);
  const release = acquireFileMutex(mutex);
  try {
    expect(() => recoverHomeAcquisition(sim.home)).toThrow("already held");
    expect(acquireHomeLock(sim.home, process.pid)).toMatchObject({ ok: false, guard, conflict: { kind: "stale" } });
    expect(readFileSync(guard, "utf8")).toBe(evidence);
    expect(existsSync(homeLockPath(sim.home))).toBe(false);
  } finally {
    release();
  }
  expect(recoverHomeAcquisition(sim.home)).toBe(true);
  expect(recoverHomeAcquisition(sim.home)).toBe(false);
  expect(existsSync(guard)).toBe(false);
});
