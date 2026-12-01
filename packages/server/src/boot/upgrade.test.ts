import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Store } from "@arise/core";
import { setup } from "../app/test-support.js";
import { Journal, journalDir } from "../upgrade/journal.js";
import { writePlan } from "../upgrade/plan.js";
import { processIdentity } from "../upgrade/runtime.js";
import { createSim } from "../upgrade/test-support.js";
import { acquireTransaction } from "../upgrade/transaction-lock.js";
import { NONCE_ENV, OPERATION_ENV } from "../upgrade/worker-ports.js";
import { awaitUpgradeLaunch, createUpgradeRuntime, resolveUpgradeBoot } from "./upgrade.js";
import { bootConfig } from "./env.js";
import { processLockDeps } from "./home-lock.js";
import { registryProblems } from "../upgrade/readiness.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const sim = createSim();
  roots.push(sim.root);
  const identity = processIdentity();
  sim.plan.target = { version: identity.productVersion, buildId: identity.buildId, schemaIndex: identity.schemaIndex };
  writePlan(sim.plan);
  return { ...sim, vars: { [OPERATION_ENV]: sim.plan.id, [NONCE_ENV]: sim.plan.nonce } };
}

describe("maintenance boot policy", () => {
  test("database startup waits for its exact durable launch ACK, not only worker ownership", async () => {
    const sim = fixture();
    sim.journal.append("swapped");
    const release = acquireTransaction(sim.plan);
    try {
      await expect(awaitUpgradeLaunch(sim.home, sim.vars, 1)).rejects.toThrow("timed out");
      sim.journal.append("candidate-started", { pid: process.pid + 1, startId: "other" });
      expect(() => resolveUpgradeBoot(sim.home, sim.vars)).toThrow("durable process launch");
      sim.journal.append("candidate-started", { pid: process.pid, startId: processLockDeps.startId(process.pid) });
      await expect(awaitUpgradeLaunch(sim.home, sim.vars)).resolves.toBeUndefined();
    } finally {
      release();
    }
    await expect(awaitUpgradeLaunch(sim.home, {})).resolves.toBeUndefined();
  });
  test("a normal boot is allowed only without unfinished transactions", () => {
    const sim = fixture();
    expect(resolveUpgradeBoot(sim.home, {})).toBeUndefined();
    new Journal(journalDir(sim.home, sim.plan.id)).append("inspected");
    expect(() => resolveUpgradeBoot(sim.home, {})).toThrow("unfinished");
  });

  test("candidate boot requires the exact plan nonce, swap decision and live worker owner", () => {
    const sim = fixture();
    sim.journal.append("inspected");
    expect(() => resolveUpgradeBoot(sim.home, sim.vars)).toThrow("active worker");
    sim.journal.append("swapped");
    expect(() => resolveUpgradeBoot(sim.home, sim.vars)).toThrow("active worker");
    const release = acquireTransaction(sim.plan);
    try {
      expect(() => resolveUpgradeBoot(sim.home, { ...sim.vars, [NONCE_ENV]: "wrong" })).toThrow("invalid");
      expect(() => resolveUpgradeBoot(sim.home, sim.vars)).toThrow("durable process launch");
      sim.journal.append("candidate-started", { pid: process.pid, startId: processLockDeps.startId(process.pid) });
      expect(resolveUpgradeBoot(sim.home, sim.vars)).toEqual({ operation: sim.plan.id, nonce: sim.plan.nonce });
    } finally {
      release();
    }
  });

  test("terminal handoff variables do not force future daemon restarts into maintenance", () => {
    const sim = fixture();
    sim.journal.append("committed");
    expect(resolveUpgradeBoot(sim.home, sim.vars)).toBeUndefined();
  });

  test("wrong executable identity is rejected before opening the database", () => {
    const sim = fixture();
    sim.plan.target.buildId = "wrong-build";
    writePlan(sim.plan);
    sim.journal.append("swapped");
    const release = acquireTransaction(sim.plan);
    try {
      sim.journal.append("candidate-started", { pid: process.pid, startId: processLockDeps.startId(process.pid) });
      expect(() => resolveUpgradeBoot(sim.home, sim.vars)).toThrow("identity mismatch");
    } finally {
      release();
    }
  });
});

test("production upgrade runtime exposes local readiness and enables only a validated durable decision", async () => {
  const sim = fixture();
  const ctx = setup();
  roots.push(ctx.dir);
  try {
    new Store(join(sim.home, "arise.db")).close();
    const dashboard = join(sim.root, "dashboard");
    mkdirSync(dashboard);
    writeFileSync(join(dashboard, "index.html"), "<html></html>");
    ctx.engine.maintenance.holdAtBoot(sim.plan.id);
    sim.plan.baseline = registryProblems(ctx.engine);
    writePlan(sim.plan);
    let starts = 0;
    let holds = 0;
    const runtime = createUpgradeRuntime({
      cfg: bootConfig({ ARISE_HOME: sim.home }),
      vars: {},
      service: ctx.engine,
      boot: { operation: sim.plan.id, nonce: sim.plan.nonce },
      dashboardDir: dashboard,
      activate: () => {
        starts++;
        return Promise.resolve();
      },
      hold: () => {
        holds++;
        return Promise.resolve();
      },
      report: (error) => {
        throw error;
      },
    });
    const request = { operation: sim.plan.id, nonce: sim.plan.nonce };
    expect(runtime.upgradeControl.readiness()).toMatchObject({ phase: "maintenance", integrity: "ok", assetsOk: true });
    expect(await runtime.upgradeControl.commit(request)).toBe(false);
    sim.journal.append("committing");
    expect(await runtime.upgradeControl.commit(request)).toBe(true);
    expect(starts).toBe(1);
    expect(await runtime.upgradeControl.hold(request)).toBe(true);
    expect(holds).toBe(1);
    expect(runtime.upgradeCoordinator.operation(sim.plan.id)?.state).toBe("committing");
  } finally {
    ctx.engine.close();
  }
});
