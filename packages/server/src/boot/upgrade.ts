import { closeSync, existsSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { UpgradeBootControl } from "../upgrade/boot-control.js";
import { desktopBoot, desktopCanCommit } from "../upgrade/desktop-handoff.js";
import { UpgradeCoordinator } from "../upgrade/coordinator.js";
import { journalDir, readEvents, project, unfinishedOperation } from "../upgrade/journal.js";
import { planPath, readPlan } from "../upgrade/plan.js";
import { type BootUpgrade, buildReadiness } from "../upgrade/readiness.js";
import { processIdentity } from "../upgrade/runtime.js";
import { UpgradeService } from "../upgrade/service.js";
import { workerOwnsTransaction } from "../upgrade/transaction-lock.js";
import { NONCE_ENV, OPERATION_ENV } from "../upgrade/worker-ports.js";
import { WORKER_ARG } from "../upgrade/worker-main.js";
import { judgeReadiness } from "../upgrade/worker-validate.js";
import type { QuestService } from "../app/quest-service.js";
import { SHUTDOWN_GRACE_MS } from "../app/quest-service.js";
import { processLockDeps } from "./home-lock.js";
import { type BootConfig, type Vars, upgradeConfig } from "./env.js";

export function resolveUpgradeBoot(home: string, vars: Vars): BootUpgrade | undefined {
  const operation = vars[OPERATION_ENV];
  const pending = unfinishedOperation(home);
  if (operation === undefined) {
    if (pending !== undefined) throw new Error(`upgrade ${pending.id} is unfinished; recover its worker before starting automation`);
    return desktopBoot(home);
  }
  const plan = readPlan(planPath(home, operation));
  const state = project(readEvents(journalDir(home, operation)));
  if (plan.home !== realpathSync(home) || vars[NONCE_ENV] !== plan.nonce) throw new Error("invalid upgrade boot handoff");
  if (state.outcome === "committed" || state.outcome === "rolled-back") return undefined;
  if (pending?.id !== operation || state.outcome !== null || !state.has("swapped") || !workerOwnsTransaction(home, operation)) {
    throw new Error("upgrade boot requires its active worker transaction");
  }
  const launch = state.last("candidate-started");
  if (launch?.["pid"] !== process.pid || launch["startId"] !== processLockDeps.startId(process.pid)) {
    throw new Error("upgrade boot has no matching durable process launch");
  }
  const expected = state.has("binary-restored") ? plan.current : plan.target;
  const identity = processIdentity();
  if (identity.productVersion !== expected.version || identity.buildId !== expected.buildId)
    throw new Error("upgrade executable identity mismatch");
  return { operation, nonce: plan.nonce };
}

export async function awaitUpgradeLaunch(home: string, vars: Vars, within = 5000): Promise<void> {
  const operation = vars[OPERATION_ENV];
  if (operation === undefined) return;
  const deadline = Date.now() + within;
  do {
    const state = project(readEvents(journalDir(home, operation)));
    if (state.outcome !== null || !workerOwnsTransaction(home, operation)) return;
    const launch = state.last("candidate-started");
    if (launch?.["pid"] === process.pid && launch["startId"] === processLockDeps.startId(process.pid)) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
  } while (Date.now() < deadline);
  throw new Error("upgrade launch acknowledgement timed out before database startup");
}

function spawnWorker(oldCopy: string, planFile: string, vars: Vars, report: (error: unknown) => void): void {
  const home = readPlan(planFile).home;
  mkdirSync(join(home, "logs"), { recursive: true, mode: 0o700 });
  const log = openSync(join(home, "logs", "upgrade-worker.log"), "a", 0o600);
  const env = { ...vars };
  delete env["ARISE_PARENT_PID"];
  delete env[OPERATION_ENV];
  delete env[NONCE_ENV];
  try {
    const child = spawn(oldCopy, [WORKER_ARG, planFile], {
      cwd: process.cwd(),
      env,
      detached: true,
      stdio: ["ignore", log, log],
    });
    child.on("error", report);
    child.unref();
  } finally {
    closeSync(log);
  }
}

export interface UpgradeRuntimeDeps {
  cfg: BootConfig;
  vars: Vars;
  service: QuestService;
  boot: BootUpgrade | undefined;
  dashboardDir: string;
  activate: () => Promise<void>;
  hold: () => Promise<void>;
  report: (error: unknown) => void;
}

export function createUpgradeRuntime(d: UpgradeRuntimeDeps) {
  const policy = upgradeConfig(d.vars);
  const identity = () => processIdentity(d.cfg.parentPid);
  const upgrade = new UpgradeService({
    engine: d.service,
    home: d.cfg.home,
    identity,
    enabled: policy.enabled,
    drainMs: policy.drainMs,
    activity: () => d.service.maintenance.activity(),
  });
  const upgradeCoordinator = new UpgradeCoordinator({
    home: d.cfg.home,
    apiBase: `http://127.0.0.1:${d.cfg.port}`,
    service: upgrade,
    engine: d.service,
    gate: d.service.maintenance,
    enabled: policy.enabled,
    drainMs: policy.drainMs,
    readinessMs: policy.readinessMs,
    windowMs: 30_000,
    stopWaitMs: SHUTDOWN_GRACE_MS + 2000,
    spawnWorker: (old, file) => spawnWorker(old, file, d.vars, d.report),
    handoff: () => process.kill(process.pid, "SIGTERM"),
    report: d.report,
    deferDrain: (run) => {
      setTimeout(run, 250);
    },
  });
  const readiness = () =>
    buildReadiness({
      engine: d.service,
      gate: d.service.maintenance,
      identity: identity(),
      boot: d.boot,
      dbPath: join(d.cfg.home, "arise.db"),
      assetsOk: () => existsSync(join(d.dashboardDir, "index.html")),
    });
  const upgradeControl = new UpgradeBootControl({
    boot: d.boot,
    readiness,
    activate: d.activate,
    hold: d.hold,
    canCommit: () => {
      if (d.boot === undefined) return false;
      if (d.boot.operation.startsWith("desktop-")) return desktopCanCommit(d.cfg.home, d.boot, readiness());
      const state = project(readEvents(journalDir(d.cfg.home, d.boot.operation)));
      const plan = readPlan(planPath(d.cfg.home, d.boot.operation));
      const expect = state.has("binary-restored") ? plan.current : plan.target;
      return (state.has("committing") || state.has("resuming")) && judgeReadiness(plan, expect, readiness()) === undefined;
    },
  });
  return { upgrade, upgradeCoordinator, upgradeControl };
}
