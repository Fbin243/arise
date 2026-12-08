import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { acquireHomeLock, liveHolder } from "../boot/home-lock.js";
import { readManifest, snapshotDir, verifySnapshot } from "./backup.js";
import { fsyncPath } from "./fsio.js";
import { Journal, type Projection, journalDir } from "./journal.js";
import { recoverStaleAppendLock } from "./journal-lock.js";
import { writePlan } from "./plan.js";
import { recoverHomeAcquisition } from "./recovery-home.js";
import { acquireRecoveryTransaction } from "./transaction-lock.js";
import { defaultFs, runWorker } from "./worker.js";
import type { Outcome, JournalEvent } from "./journal.js";
import type { Plan, WorkerFs, WorkerPorts } from "./worker-types.js";
import { rejectProtectedTarget } from "./path-safety.js";
import { ownedTree } from "./safe-tree.js";
import { restoredHomeMatches } from "./restore-proof.js";

function digest(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function assertRecoverable(projection: Projection): void {
  if (projection.has("committing") || projection.has("committed") || projection.has("resuming")) {
    throw new Error("commit may have enabled work; offline recovery will not restore data");
  }
  if (projection.outcome === "rolled-back" || projection.outcome === "aborted") throw new Error("operation is already terminal");
}

function writersStopped(projection: Projection, ports: WorkerPorts): void {
  const launch = projection.last("candidate-started");
  if (launch === undefined) return;
  const pid = launch["pid"];
  const start = launch["startId"];
  if (typeof pid !== "number" || typeof start !== "string" || start === "") throw new Error("candidate writer identity is unknown");
  if (ports.adopt(pid, start)?.stopped?.() !== true) throw new Error("candidate process group is not confirmed stopped");
}

function verifyOld(plan: Plan): string {
  const expected = plan.stamp.split(":").at(-1);
  if (expected === undefined || !/^[a-f0-9]{64}$/.test(expected) || digest(plan.oldCopy) !== expected) {
    throw new Error("the preserved old executable does not match the inspected digest");
  }
  return expected;
}

function restoreOffline(plan: Plan, journal: Journal, fs: WorkerFs): void {
  const projection = journal.projection();
  const dir = snapshotDir(plan.home, plan.id);
  if (readManifest(dir).id !== plan.id || verifySnapshot(dir).length !== 0) throw new Error("snapshot integrity is not confirmed");
  journal.append("rolling-back", { code: "offline-recovery", message: "operator resumed this pre-commit recovery while offline" });
  if (!projection.has("data-restored")) {
    const failed = join(dir, "failed");
    if (existsSync(failed)) {
      if (ownedTree(dir, "failed", "failed", plan.id) === undefined) throw new Error("interrupted restore is not proven complete");
      const ledger = lstatSync(join(failed, "restore-ledger.json"), { throwIfNoEntry: false });
      if (ledger !== undefined || !restoredHomeMatches(plan.home, dir)) fs.restore(plan);
      journal.append("data-restored", { failed, resumed: true });
    } else {
      journal.append("data-restored", { failed: fs.restore(plan) });
    }
  }
  fs.restoreBinary(plan);
  verifyOld(plan);
  if (digest(plan.dest) !== digest(plan.oldCopy)) throw new Error("restored executable digest differs");
  journal.append("binary-restored", { resumed: projection.has("binary-restored") });
}

async function restartUnchanged(plan: Plan, journal: Journal, ports: WorkerPorts): Promise<Outcome> {
  journal.append("aborted", { code: "offline-recovery", message: "pre-swap operation cancelled offline without restoring data" });
  await ports.spawn(plan.dest, null);
  const deadline = ports.now() + plan.readinessMs;
  while (ports.now() < deadline) {
    const ready = await ports.readiness();
    if (ready?.phase === "running" && ready.productVersion === plan.current.version && ready.buildId === plan.current.buildId)
      return "aborted";
    await ports.sleep(250);
  }
  journal.append("recovery-required", {
    code: "old-not-ready",
    message: "previous daemon did not confirm readiness; data was not restored",
  });
  return "recovery-required";
}

function lastSequence(events: readonly JournalEvent[]): string {
  return events.at(-1)?.digest ?? "";
}

export async function recoverUpgrade(plan: Plan, ports: WorkerPorts, fs: WorkerFs = defaultFs): Promise<Outcome> {
  rejectProtectedTarget(plan.home);
  const journal = new Journal(journalDir(plan.home, plan.id), ports.now);
  assertRecoverable(journal.projection());
  if (ports.lockHeld() || liveHolder(plan.home) !== undefined) throw new Error("the daemon must be offline before operator recovery");
  const before = lastSequence(journal.events());
  const release = acquireRecoveryTransaction(plan, () => {
    if (lastSequence(journal.events()) !== before) throw new Error("operation changed while acquiring recovery ownership");
    plan.nonce = randomBytes(24).toString("hex");
    writePlan(plan);
  });
  try {
    recoverHomeAcquisition(plan.home);
    const home = acquireHomeLock(plan.home, process.pid);
    if (!home.ok) throw new Error("another process owns the recovery home");
    try {
      recoverStaleAppendLock(journal.dir);
      assertRecoverable(journal.projection());
      writersStopped(journal.projection(), ports);
      const old = verifyOld(plan);
      let held = true;
      const wrapped: WorkerPorts = {
        ...ports,
        withHome(work) {
          if (!held) return ports.withHome(work);
          return work();
        },
        lockHeld: () => !held && ports.lockHeld(),
        spawn: (binary, operation) => {
          home.release();
          held = false;
          return ports.spawn(binary, operation);
        },
      };
      if (!journal.projection().has("backed-up")) {
        if (!existsSync(plan.dest) || digest(plan.dest) !== old) throw new Error("pre-backup executable changed; recovery is not safe");
        return await restartUnchanged(plan, journal, wrapped);
      }
      restoreOffline(plan, journal, fs);
      fsyncPath(plan.home);
      return await runWorker(plan, wrapped, fs);
    } finally {
      home.release();
    }
  } finally {
    release();
  }
}
