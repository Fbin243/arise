import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { journalDir } from "../packages/server/src/upgrade/journal.ts";
import { writePlan } from "../packages/server/src/upgrade/plan.ts";
import { createSim } from "../packages/server/src/upgrade/test-support.ts";
import { transactionLockPath } from "../packages/server/src/upgrade/transaction-lock.ts";
import { workerMain } from "../packages/server/src/upgrade/worker-main.ts";
import { awaitWorkerReady, runOrderingFixture } from "./upgrade-worker-ordering-fixture.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function terminalFixture() {
  const sim = createSim();
  roots.push(sim.root);
  sim.journal.append("worker-ready", { pid: process.pid });
  sim.journal.append("rolled-back");
  const planFile = writePlan(sim.plan);
  const dir = journalDir(sim.home, sim.plan.id);
  return { sim, planFile, dir };
}

test("a terminal rollback journal precedes result publication and worker transaction release", async () => {
  const { sim, planFile, dir } = terminalFixture();
  expect(sim.journal.projection().outcome).toBe("rolled-back");
  expect(existsSync(join(dir, "result.json"))).toBe(false);
  expect(await workerMain([planFile])).toBe(1);
  expect(JSON.parse(readFileSync(join(dir, "result.json"), "utf8"))).toEqual({ outcome: "rolled-back" });
  expect(existsSync(transactionLockPath(sim.home))).toBe(false);
  expect(existsSync(join(sim.root, "bin", ".arise-upgrade.lock"))).toBe(false);
});

test("result publication failure leaves a terminal rollback without a result even after transaction release", async () => {
  const { sim, planFile, dir } = terminalFixture();
  const obstruction = join(dir, `result.json.tmp-${String(process.pid)}`);
  writeFileSync(obstruction, "fixture-only publication obstruction", { mode: 0o600 });
  await expect(workerMain([planFile])).rejects.toMatchObject({ code: "EEXIST" });
  expect(sim.journal.projection().outcome).toBe("rolled-back");
  expect(existsSync(join(dir, "result.json"))).toBe(false);
  expect(readFileSync(obstruction, "utf8")).toBe("fixture-only publication obstruction");
  expect(existsSync(transactionLockPath(sim.home))).toBe(false);
  expect(existsSync(join(sim.root, "bin", ".arise-upgrade.lock"))).toBe(false);
});

test("worker startup reports explicit early exits instead of waiting for a generic readiness timeout", async () => {
  for (const exit of [
    { code: 23, signal: null },
    { code: 0, signal: null },
    { code: null, signal: "SIGTERM" },
  ]) {
    const ready = Promise.withResolvers<void>();
    await expect(awaitWorkerReady(ready.promise, Promise.resolve(exit))).rejects.toThrow(
      `fixture worker exited before readiness: code=${String(exit.code)} signal=${exit.signal ?? "none"}`,
    );
  }
});

test("worker startup preserves handshake errors and accepts an explicit ready acknowledgement", async () => {
  const exit = Promise.withResolvers<{ code: number | null; signal: string | null }>();
  const primary = new Error("fixture module import failed");
  await expect(awaitWorkerReady(Promise.reject(primary), exit.promise)).rejects.toBe(primary);
  await expect(awaitWorkerReady(Promise.resolve(), exit.promise)).resolves.toBeUndefined();
});

test("worker startup remains bounded when neither readiness nor exit arrives", async () => {
  const ready = Promise.withResolvers<void>();
  const exit = Promise.withResolvers<{ code: number | null; signal: string | null }>();
  await expect(awaitWorkerReady(ready.promise, exit.promise, 25)).rejects.toThrow(
    "fixture startup timed out before publication-ready (25 ms)",
  );
});

test("owned candidate cleanup before result publication does not terminate the detached worker", async () => {
  const result = await runOrderingFixture();
  const trace = readFileSync(join(result.evidence, "ordering.jsonl"), "utf8");
  const stages = trace
    .trim()
    .split("\n")
    .map((line) => {
      const value: unknown = JSON.parse(line);
      if (typeof value !== "object" || value === null) throw new Error("invalid ordering evidence");
      const entry = Object.fromEntries(Object.entries(value));
      return entry["stage"];
    });
  expect(result.workerExit).toBe(1);
  const expected = [
    "transaction-acquired",
    "terminal-visible",
    "cleanup-begin",
    "candidate-exited",
    "barrier-release",
    "result-write-begin",
    "result-write-end",
    "transaction-release-begin",
    "transaction-release-end",
    "worker-return",
  ];
  expect(stages.filter((stage) => expected.includes(String(stage)))).toEqual(expected);
  expect(stages).toContain("cleanup-finished");
  expect(stages).toContain("worker-spawned");
  expect(stages).toContain("worker-start");
  expect(stages).toContain("module-import-begin");
  expect(stages).toContain("module-import-end");
  expect(stages).toContain("transaction-acquire-begin");
  expect(stages).not.toContain("worker-exception");
  expect(trace.length).toBeLessThan(32768);
  expect(trace).toContain('"result":false');
  expect(trace).toContain('"result":true');
  expect(trace).toContain('"resultTemp":false');
  expect(trace).toContain('"startId":');
  expect(trace).toContain('"ps":');
  expect(readFileSync(join(result.evidence, "cleanup-diagnostics.json"), "utf8")).toContain('"result":"rolled-back"');
}, 60_000);
