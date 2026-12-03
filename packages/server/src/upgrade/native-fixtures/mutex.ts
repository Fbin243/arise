import { appendFileSync, closeSync, existsSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { acquireFileMutex } from "@arise/core";
import { createFileMutex, mutexIo } from "../../../../core/src/store/file-mutex.js";
import { processLockDeps } from "../../boot/home-lock.js";
import { acquireRecoveryGuard } from "../recovery-lock.js";
import { acquireRecoveryTransaction, acquireTransaction, transactionLockPath } from "../transaction-lock.js";
import type { Plan } from "../worker-types.js";

function required(index: number): string {
  const value = process.argv[index];
  if (value === undefined) throw new Error("missing mutex fixture arguments");
  return value;
}

const file = required(2);
const control = required(3);
const mode = required(4);
const name = required(5);
const plan: Plan = JSON.parse(readFileSync(file, "utf8"));
const gate = `${transactionLockPath(plan.home)}.gate`;
const result = join(control, `${name}-result`);

async function wait(path: string): Promise<void> {
  while (!existsSync(path)) await Bun.sleep(5);
}

function record(value: unknown): void {
  const pending = `${result}.tmp`;
  writeFileSync(pending, JSON.stringify(value));
  renameSync(pending, result);
}

async function hold(release: () => void): Promise<void> {
  record({ ok: true, pid: process.pid, startId: processLockDeps.startId(process.pid) });
  await wait(join(control, `${name}-release`));
  release();
}

async function owner(): Promise<void> {
  if (mode === "before-marker") return hold(acquireFileMutex(`${gate}.sqlite`));
  if (mode === "after-marker") return hold(acquireRecoveryGuard(gate, plan.id));
  if (mode === "empty-marker" || mode === "legacy-marker") {
    const release = acquireFileMutex(`${gate}.sqlite`);
    const fd = openSync(gate, "wx", 0o600);
    if (mode === "legacy-marker") {
      writeFileSync(
        fd,
        JSON.stringify({ pid: process.pid, startId: processLockDeps.startId(process.pid), token: "legacy", operation: plan.id }),
      );
      mutexIo.sync(fd);
    }
    closeSync(fd);
    return hold(release);
  }
  if (mode === "close-before" || mode === "close-after") {
    const acquire = createFileMutex({
      ...mutexIo,
      closeDatabase: (raw) => {
        if (mode === "close-after") mutexIo.closeDatabase(raw);
        throw new Error("fixture close failure");
      },
    });
    const release = acquire(`${gate}.sqlite`);
    try {
      release();
    } catch (error) {
      record({ ok: true, error: String(error) });
    }
    await wait(join(control, `${name}-release`));
    return;
  }
  throw new Error("unknown mutex fixture mode");
}

async function competition(): Promise<void> {
  writeFileSync(join(control, `${name}-ready`), "ready");
  await wait(join(control, `${name}-go`));
  if (mode === "legacy") {
    const fd = openSync(gate, "wx", 0o600);
    closeSync(fd);
    record({ ok: true, error: "legacy acquisition unexpectedly succeeded" });
    return;
  }
  const release =
    mode === "normal"
      ? acquireTransaction(plan)
      : acquireRecoveryTransaction(plan, () => {
          appendFileSync(join(control, "mutex-prepared"), `${name}\n`);
        });
  record({ ok: true, owner: readFileSync(transactionLockPath(plan.home), "utf8") });
  await wait(join(control, "mutex-release"));
  release();
}

try {
  if (["normal", "recover", "legacy"].includes(mode)) await competition();
  else await owner();
} catch (error) {
  record({ ok: false, error: String(error) });
}
