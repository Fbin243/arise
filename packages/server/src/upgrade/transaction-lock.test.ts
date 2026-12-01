import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createSim } from "./test-support.js";
import { acquireTransaction, transactionLockPath, workerOwnsTransaction } from "./transaction-lock.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const sim = createSim();
  roots.push(sim.root);
  return sim;
}

describe("upgrade transaction ownership", () => {
  test("exclusively owns both home and installation and releases only its own token", () => {
    const sim = fixture();
    const release = acquireTransaction(sim.plan);
    expect(workerOwnsTransaction(sim.home, sim.plan.id)).toBe(true);
    expect(workerOwnsTransaction(sim.home, "other")).toBe(false);
    expect(() => acquireTransaction(sim.plan)).toThrow();
    release();
    expect(workerOwnsTransaction(sim.home, sim.plan.id)).toBe(false);
    expect(existsSync(join(dirname(sim.plan.dest), ".arise-upgrade.lock"))).toBe(false);
  });

  test("two homes cannot mutate the same executable", () => {
    const first = fixture();
    const second = fixture();
    const release = acquireTransaction(first.plan);
    expect(() => acquireTransaction({ ...second.plan, dest: first.plan.dest })).toThrow();
    expect(existsSync(transactionLockPath(second.home))).toBe(false);
    release();
  });

  test("a replaced owner is never unlinked and unknown or stale holders fail closed", () => {
    const sim = fixture();
    const release = acquireTransaction(sim.plan);
    const path = transactionLockPath(sim.home);
    writeFileSync(path, JSON.stringify({ pid: process.pid, startId: "different", token: "replacement", operation: "other" }));
    release();
    expect(existsSync(path)).toBe(true);
    expect(workerOwnsTransaction(sim.home, sim.plan.id)).toBe(false);
    expect(() => acquireTransaction(sim.plan)).toThrow();
  });
});
