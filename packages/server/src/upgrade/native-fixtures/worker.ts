import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readProcessEnv } from "../../boot/env.js";
import { fsyncPath } from "../fsio.js";
import { swapIn } from "../swap.js";
import { realPorts } from "../worker-ports.js";
import { defaultFs, runWorker } from "../worker.js";
import type { Plan, WorkerFs } from "../worker-types.js";
import { acquireTransaction } from "../transaction-lock.js";
import { recoveryMain } from "../recovery-main.js";
import { planPath, writePlan } from "../plan.js";
import { acquireAppendLock } from "../journal-lock.js";
import { journalDir } from "../journal.js";
import { restoreSnapshot, snapshotDir } from "../backup.js";
import { competeRecovery } from "./compete.js";
import { processSupervisorMain } from "@arise/sdk/process-supervisor";

if (process.argv[2] === "__arise-process-supervisor") process.exit(await processSupervisorMain());

const path = process.argv[2];
if (path === undefined) throw new Error("native fixture plan is required");
const plan: Plan = JSON.parse(readFileSync(path, "utf8"));
const control = requiredControl();
const crash = process.argv[4] ?? "";
const ports = realPorts(plan, { ...readProcessEnv(), NATIVE_CONTROL: control });
if (crash.startsWith("offline-recovery-race-")) await competeRecovery(plan, ports, control, crash);
if (crash === "offline-recovery") {
  if (!existsSync(planPath(plan.home, plan.id))) writePlan(plan);
  process.exit(await recoveryMain([plan.id], { ...readProcessEnv(), ARISE_HOME: plan.home, NATIVE_CONTROL: control }));
}

if (["transaction-hold", "transaction-probe", "transaction-crash", "append-lock-crash"].includes(crash)) {
  const release = acquireTransaction(plan);
  try {
    writeFileSync(join(control, "transaction-ready"), "ready");
    if (crash === "transaction-crash") checkpoint(crash);
    if (crash === "append-lock-crash") {
      const append = acquireAppendLock(journalDir(plan.home, plan.id));
      try {
        checkpoint(crash);
      } finally {
        append();
      }
    }
    if (crash === "transaction-hold") {
      while (!existsSync(join(control, "transaction-release"))) await Bun.sleep(10);
    }
  } finally {
    release();
  }
  process.exit(0);
}

function requiredControl(): string {
  const value = process.argv[3];
  if (value === undefined) throw new Error("native fixture control is required");
  return value;
}

function checkpoint(name: string): void {
  if (crash !== name) return;
  writeFileSync(join(control, "killed-at"), name);
  process.kill(process.pid, "SIGKILL");
}

const fs: WorkerFs = {
  ...defaultFs,
  restore(value) {
    const dir = snapshotDir(value.home, value.id);
    const result = join(dir, "failed");
    restoreSnapshot(value.home, dir, result, {
      checkpoint: (phase) => checkpoint(phase === "moved-file" ? "partial-move" : "partial-publish"),
    });
    checkpoint("home-restored");
    return result;
  },
  snapshot(value) {
    const result = defaultFs.snapshot(value);
    checkpoint("snapshot-written");
    return result;
  },
  swap(value) {
    swapIn(value.dest, value.candidate, value.stamp, {
      rename(from, to) {
        renameSync(from, to);
        checkpoint("binary-renamed");
      },
      sync(dir) {
        fsyncPath(dir);
        checkpoint("binary-synced");
      },
    });
  },
};

const outcome = await runWorker(
  plan,
  {
    ...ports,
    checkpoint,
    async commit() {
      const result = await ports.commit();
      checkpoint("enabled-work");
      return result;
    },
  },
  fs,
);
writeFileSync(join(control, "outcome"), outcome);
process.exit(0);
