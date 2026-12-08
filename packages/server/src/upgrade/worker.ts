import { BackupError, pruneSnapshots, restoreSnapshot, snapshotDir, createSnapshot } from "./backup.js";
import { Journal, type Outcome, type Projection, journalDir } from "./journal.js";
import { SwapError, cleanupStaging, restoreBinary, swapIn } from "./swap.js";
import { awaitReady, judgeReadiness } from "./worker-validate.js";
import { type Child, type Failure, type Plan, type WorkerFs, type WorkerPorts, failure, proofOf } from "./worker-types.js";
import { join } from "node:path";

export const defaultFs: WorkerFs = {
  snapshot: (plan) => createSnapshot(plan.home, plan.id).dir,
  restore: (plan) => {
    const dir = snapshotDir(plan.home, plan.id);
    const failed = join(dir, "failed");
    restoreSnapshot(plan.home, dir, failed);
    return failed;
  },
  swap: (plan) => {
    swapIn(plan.dest, plan.candidate, plan.stamp);
    cleanupStaging(plan.dest, plan.id);
  },
  restoreBinary: (plan) => restoreBinary(plan.dest, plan.oldCopy, plan.id),
  prune: (plan) => {
    pruneSnapshots(plan.home, 2, [plan.id]);
  },
};

interface Context {
  plan: Plan;
  ports: WorkerPorts;
  fs: WorkerFs;
  journal: Journal;
  child: Child | undefined;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function codeOf(error: unknown): string {
  return error instanceof BackupError || error instanceof SwapError ? error.code : "failed";
}

function mark(c: Context, type: Parameters<Journal["append"]>[0], data: Record<string, unknown> = {}): void {
  c.journal.append(type, data);
  c.ports.checkpoint?.(type);
}

async function waitFor(c: Context, within: number, done: () => boolean): Promise<boolean> {
  const deadline = c.ports.now() + within;
  while (c.ports.now() < deadline) {
    if (done()) return true;
    await c.ports.sleep(200);
  }
  return done();
}

async function ensureStopped(c: Context, child: Child | undefined): Promise<boolean> {
  if (child === undefined) return false;
  const settled = () => !c.ports.lockHeld() && child.stopped?.() === true;
  if (settled()) return true;
  child?.kill("SIGTERM");
  if (await waitFor(c, c.plan.stopWaitMs, settled)) return true;
  child?.kill("SIGKILL");
  return await waitFor(c, c.plan.stopWaitMs, settled);
}

function fail(c: Context, f: Failure): void {
  mark(c, "recovery-required", {
    ...f,
    guidance: `inspect ${journalDir(c.plan.home, c.plan.id)} and the failed state under backups/upgrades/${c.plan.id}`,
  });
}

async function bootAndCommit(c: Context, expect: Plan["target"]): Promise<Failure | undefined> {
  const child = await c.ports.spawn(c.plan.dest, c.plan.id);
  c.child = child;
  mark(c, "candidate-started", { pid: child.pid, startId: child.startId ?? null, build: expect.buildId });
  const problem = await awaitReady(c.plan, c.ports, () => child.alive(), expect);
  if (problem !== undefined) return problem;
  return undefined;
}

async function handoff(c: Context): Promise<void> {
  const p = c.journal.projection();
  if (!p.has("worker-ready")) mark(c, "worker-ready", { pid: process.pid });
  const resolved = await waitFor(c, c.plan.handoffMs, () => {
    const now = c.journal.projection();
    return now.has("drained") || now.outcome !== null;
  });
  const after = c.journal.projection();
  if (after.outcome !== null || after.has("drained")) return;
  if (!resolved && !c.ports.lockHeld()) {
    mark(c, "aborted", { code: "daemon-lost", message: "the daemon stopped before handing off" });
    await restartOld(c);
    return;
  }
  mark(c, "aborted", { code: "handoff-timeout", message: "the daemon did not finish draining in time" });
}

async function restartOld(c: Context): Promise<void> {
  const child = await c.ports.spawn(c.plan.dest, null);
  c.child = child;
  const deadline = c.ports.now() + c.plan.readinessMs;
  while (c.ports.now() < deadline) {
    const r = await c.ports.readiness();
    if (r?.phase === "running") return;
    await c.ports.sleep(250);
  }
  c.journal.append("note", { warning: "the previous daemon did not confirm it is running again" });
}

async function stopped(c: Context): Promise<void> {
  if (await waitFor(c, c.plan.stopWaitMs, () => !c.ports.lockHeld())) mark(c, "stopped");
  else fail(c, failure("stop-timeout", "the daemon did not release the home after draining"));
}

type Attempt<T> = { ok: true; value: T } | { ok: false; failure: Failure };

function attempt<T>(work: () => T): Attempt<T> {
  try {
    return { ok: true, value: work() };
  } catch (error) {
    return { ok: false, failure: failure(codeOf(error), message(error)) };
  }
}

async function backup(c: Context): Promise<void> {
  const result = attempt(() => c.ports.withHome(() => c.fs.snapshot(c.plan)));
  if (result.ok) {
    mark(c, "backed-up", { dir: result.value });
    return;
  }
  mark(c, "aborted", { ...result.failure });
  await restartOld(c);
}

async function swap(c: Context): Promise<void> {
  const result = attempt(() => c.ports.withHome(() => c.fs.swap(c.plan)));
  if (result.ok) {
    mark(c, "swapped");
    return;
  }
  if (result.failure.code === "swap-uncertain") {
    fail(c, result.failure);
    return;
  }
  mark(c, "aborted", { ...result.failure });
  await restartOld(c);
}

async function candidate(c: Context): Promise<void> {
  const problem = await bootAndCommit(c, c.plan.target);
  if (problem !== undefined) {
    await rollback(c, problem);
    return;
  }
  mark(c, "validating");
  await commit(c);
}

async function commit(c: Context): Promise<void> {
  mark(c, "committing");
  const accepted = (await c.ports.commit().catch(() => false)) || (await runningNow(c));
  if (!accepted) {
    const held = await c.ports.hold().then(
      () => true,
      () => false,
    );
    fail(
      c,
      failure(
        "commit-uncertain",
        held
          ? "commit acceptance could not be confirmed; the candidate is held in maintenance and data was not restored"
          : "commit acceptance could not be confirmed and maintenance could not be confirmed; data was not restored",
      ),
    );
    return;
  }
  mark(c, "committed", { build: c.plan.target.buildId });
  c.fs.prune(c.plan);
  await observeWindow(c);
}

async function runningNow(c: Context, expect = c.plan.target): Promise<boolean> {
  try {
    const r = await c.ports.readiness();
    return r?.phase === "running" && r.proof === proofOf(c.plan.nonce, r.bootId) && judgeReadiness(c.plan, expect, r) === undefined;
  } catch (error) {
    c.journal.append("note", { warning: `commit readiness could not be read: ${message(error)}` });
    return false;
  }
}

async function observeWindow(c: Context): Promise<void> {
  const until = c.ports.now() + c.plan.windowMs;
  while (c.ports.now() < until) {
    await c.ports.sleep(1000);
    const r = await c.ports.readiness();
    if (r === undefined || r.phase !== "running" || r.integrity !== "ok") {
      const held = await c.ports.hold().then(
        () => true,
        () => false,
      );
      c.journal.append("note", {
        warning: held
          ? "the new version became unhealthy after it accepted work; it is held in maintenance and data was not restored automatically"
          : "the new version became unhealthy after it accepted work and could not be held in maintenance; data was not restored automatically",
      });
      return;
    }
  }
}

async function rollback(c: Context, reason: Failure): Promise<void> {
  const p = c.journal.projection();
  if (p.state !== "rolling-back") mark(c, "rolling-back", { code: reason.code, message: reason.message });
  const offlineCheckpoint = p.state === "data-restored" || p.state === "binary-restored";
  if (!offlineCheckpoint && !(await ensureStopped(c, c.child ?? adopted(c, p)))) {
    fail(c, failure("candidate-stuck", "the new version could not be stopped; nothing was restored"));
    return;
  }
  if (!restoreOwned(c, p)) return;
  const problem = await bootAndCommit(c, c.plan.current);
  if (problem !== undefined) {
    fail(c, problem);
    return;
  }
  mark(c, "resuming");
  const accepted = (await c.ports.commit().catch(() => false)) || (await runningNow(c, c.plan.current));
  if (accepted) mark(c, "rolled-back", { code: reason.code, message: reason.message });
  else fail(c, failure("old-commit-failed", "the previous version did not resume"));
}

function adopted(c: Context, p: Projection): Child | undefined {
  const pid = p.last("candidate-started")?.["pid"];
  const startId = p.last("candidate-started")?.["startId"];
  return typeof pid === "number" ? c.ports.adopt(pid, typeof startId === "string" ? startId : undefined) : undefined;
}

function restoreAll(c: Context, p: Projection): boolean {
  if (!p.has("data-restored")) {
    const data = attempt(() => c.fs.restore(c.plan));
    if (!data.ok) return restoreFailed(c, data.failure);
    mark(c, "data-restored", { failed: data.value });
  }
  if (!p.has("binary-restored")) {
    const binary = attempt(() => c.fs.restoreBinary(c.plan));
    if (!binary.ok) return restoreFailed(c, binary.failure);
    mark(c, "binary-restored");
  }
  return true;
}

function restoreOwned(c: Context, p: Projection): boolean {
  let entered = false;
  try {
    return c.ports.withHome(() => {
      entered = true;
      return restoreAll(c, p);
    });
  } catch (error) {
    if (entered) throw error;
    fail(c, failure("home-not-offline", message(error)));
    return false;
  }
}

function restoreFailed(c: Context, f: Failure): false {
  fail(c, failure("restore-failed", f.message));
  return false;
}

async function step(c: Context, p: Projection): Promise<void> {
  switch (p.state) {
    case "empty":
    case "inspected":
    case "staged":
    case "worker-ready":
    case "draining":
    case "progress":
    case "note":
      return await handoff(c);
    case "drained":
      return await stopped(c);
    case "stopped":
      return await backup(c);
    case "backed-up":
      return await swap(c);
    case "swapped":
      return await candidate(c);
    case "candidate-started":
    case "validating":
      return await rollback(c, failure("worker-restarted", "the worker restarted before the new version was committed"));
    case "committing":
      return (await runningNow(c)) ? mark(c, "committed", { build: c.plan.target.buildId }) : await commit(c);
    case "resuming":
      if (await runningNow(c, c.plan.current)) mark(c, "rolled-back", { code: "resumed", message: "old daemon activation was confirmed" });
      else fail(c, failure("resume-uncertain", "old daemon may have accepted work; data was not restored"));
      return;
    case "rolling-back":
    case "data-restored":
    case "binary-restored":
      return await rollback(c, failure("resumed", "continuing an interrupted rollback"));
    case "committed":
    case "aborted":
    case "rolled-back":
    case "recovery-required":
      return;
  }
}

export async function runWorker(plan: Plan, ports: WorkerPorts, fs: WorkerFs = defaultFs): Promise<Outcome> {
  const journal = new Journal(journalDir(plan.home, plan.id), () => ports.now());
  const c: Context = { plan, ports, fs, journal, child: undefined };
  for (let guard = 0; guard < 64; guard++) {
    const p = journal.projection();
    if (p.outcome !== null) return p.outcome;
    await step(c, p);
  }
  fail(c, failure("worker-loop", "the worker made no progress"));
  return "recovery-required";
}
