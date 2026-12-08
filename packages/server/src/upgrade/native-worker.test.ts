import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkDatabaseFile } from "@arise/core";
import { NativeFixtures, type NativeCase } from "./native-fixtures/support.js";
import { snapshotDir } from "./backup.js";
import { probeProcess } from "@arise/sdk/process";

const fixtures = new NativeFixtures();
beforeAll(async () => await fixtures.build(), 120000);
afterAll(async () => await fixtures.cleanup(), 30000);
afterEach(async () => await fixtures.stop(), 30000);

function data(fixture: NativeCase): string {
  return readFileSync(join(fixture.plan.home, "state", "data.txt"), "utf8");
}

function events(fixture: NativeCase): string[] {
  return fixture.journal.events().map((event) => event.type);
}

describe("native-host compiled fixtures using the production worker engine", () => {
  test("commits after snapshot, executable replacement and authenticated maintenance readiness", async () => {
    const fixture = fixtures.create();
    expect(await fixtures.run(fixture)).toBe(0);
    expect(fixture.journal.projection().outcome).toBe("committed");
    expect(data(fixture)).toBe("new-accepted-work");
    expect(events(fixture)).toContain("backed-up");
    expect(existsSync(join(snapshotDir(fixture.plan.home, fixture.plan.id), "COMPLETE"))).toBe(true);
    await fixtures.stop();
    const identities: { pid: number; startId: string }[] = readFileSync(join(fixture.control, "processes"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(identities.length).toBeGreaterThan(0);
    for (const identity of identities) {
      const current = probeProcess(identity.pid);
      expect(current.status === "alive" && current.identity.startId === identity.startId).toBe(false);
    }
  }, 60000);

  for (const mode of ["wrong-build"]) {
    test(`${mode} stops the native candidate before restoring and booting the old executable`, async () => {
      const fixture = fixtures.create(mode);
      expect(await fixtures.run(fixture)).toBe(0);
      expect({
        outcome: fixture.journal.projection().outcome,
        events: fixture.journal.events().slice(-3),
        log: readFileSync(join(fixture.plan.home, "logs", "upgrade-native-op.log"), "utf8"),
      }).toMatchObject({
        outcome: "rolled-back",
      });
      expect(data(fixture)).toBe("old-accepted-work");
      expect(readFileSync(join(fixture.control, "old-input"), "utf8")).toBe("original");
      const failed = join(snapshotDir(fixture.plan.home, fixture.plan.id), "failed", "tree", "state", "data.txt");
      expect(readFileSync(failed, "utf8")).toBe("migrated");
      expect(events(fixture)).toContain("binary-restored");
      expect(checkDatabaseFile(join(fixture.plan.home, "arise.db")).integrity).toBe("ok");
    }, 60000);
  }

  for (const checkpoint of ["swapped", "candidate-started", "committing"]) {
    test(`SIGKILLs the worker itself after durable ${checkpoint} and resumes from disk`, async () => {
      const fixture = fixtures.create();
      expect(await fixtures.run(fixture, checkpoint)).not.toBe(0);
      expect(readFileSync(join(fixture.control, "killed-at"), "utf8")).toBe(checkpoint);
      expect(events(fixture)).toContain(checkpoint);
      expect(await fixtures.run(fixture)).toBe(0);
      const outcome = fixture.journal.projection().outcome;
      expect(["committed", "rolled-back", "recovery-required"]).toContain(outcome ?? "missing");
      expect(events(fixture).filter((event) => event === outcome)).toHaveLength(1);
      if (outcome === "recovery-required") {
        expect(checkpoint).toBe("candidate-started");
        expect(fixture.journal.projection().last("recovery-required")?.["code"]).toBe("candidate-stuck");
        expect(events(fixture)).not.toContain("data-restored");
      }
    }, 60000);
  }

  for (const checkpoint of ["binary-renamed"]) {
    test(`preserves evidence when death interrupts ${checkpoint} before its journal ACK`, async () => {
      const fixture = fixtures.create();
      expect(await fixtures.run(fixture, checkpoint)).not.toBe(0);
      expect(readFileSync(join(fixture.control, "killed-at"), "utf8")).toBe(checkpoint);
      expect(data(fixture)).toBe("original");
      expect(events(fixture)).not.toContain("candidate-started");
      expect(existsSync(join(snapshotDir(fixture.plan.home, fixture.plan.id), "COMPLETE"))).toBe(true);
      expect(existsSync(fixture.plan.oldCopy)).toBe(true);
    }, 60000);
  }

  for (const checkpoint of ["binary-renamed", "snapshot-written"]) {
    test(`production offline recovery handles native death at ${checkpoint} without replaying candidate work`, async () => {
      const fixture = fixtures.create();
      expect(await fixtures.run(fixture, checkpoint)).not.toBe(0);
      const exit = await fixtures.run(fixture, "offline-recovery");
      expect(exit).toBe(checkpoint === "snapshot-written" ? 1 : 0);
      expect(fixture.journal.projection().outcome).toBe(checkpoint === "snapshot-written" ? "aborted" : "rolled-back");
      expect(data(fixture)).toBe(checkpoint === "snapshot-written" ? "original" : "old-accepted-work");
      expect(readFileSync(join(fixture.control, "old-input"), "utf8")).toBe("original");
    }, 60000);
  }

  test("old-daemon activation writes followed by death are protected by durable resume intent", async () => {
    const fixture = fixtures.create("old-enable-exit");
    expect(await fixtures.run(fixture)).toBe(0);
    expect(fixture.journal.projection().outcome).toBe("recovery-required");
    expect(events(fixture)).toContain("resuming");
    expect(data(fixture)).toBe("old-accepted-work");
    expect(await fixtures.run(fixture, "offline-recovery")).not.toBe(0);
    expect(data(fixture)).toBe("old-accepted-work");
    expect(events(fixture).filter((event) => event === "data-restored")).toHaveLength(1);
  }, 60000);

  for (const checkpoint of ["transaction-crash"]) {
    test(`offline recovery reclaims ${checkpoint} only after the compiled lock owner is dead`, async () => {
      const fixture = fixtures.create();
      expect(await fixtures.run(fixture, checkpoint)).not.toBe(0);
      expect(existsSync(join(fixture.plan.home, "state", "upgrade.lock"))).toBe(true);
      expect(await fixtures.run(fixture, "offline-recovery")).toBe(1);
      expect(fixture.journal.projection().outcome).toBe("aborted");
      expect(existsSync(join(fixture.plan.home, "state", "upgrade.lock"))).toBe(false);
      expect(existsSync(join(fixture.journal.dir, "append.lock"))).toBe(false);
      expect(data(fixture)).toBe("original");
    }, 60000);
  }

  for (const mode of ["ambiguous", "ambiguous-unreachable"]) {
    test(`${mode} commit acknowledgement after enable-work never restores accepted data`, async () => {
      const fixture = fixtures.create(mode);
      expect(await fixtures.run(fixture)).toBe(0);
      expect(fixture.journal.projection().outcome).toBe("recovery-required");
      expect(data(fixture)).toBe("new-accepted-work");
      expect(existsSync(join(fixture.control, "held"))).toBe(mode === "ambiguous");
      expect(events(fixture)).not.toContain("data-restored");
    }, 60000);
  }

  for (const checkpoint of ["data-restored"] as const) {
    test(`resumes rollback after native worker death at ${checkpoint} without discarding failed data`, async () => {
      const fixture = fixtures.create("migration-exit");
      expect(await fixtures.run(fixture, checkpoint)).not.toBe(0);
      expect(fixture.journal.projection().state).toBe(checkpoint);
      expect(data(fixture)).toBe("original");
      expect(await fixtures.run(fixture)).toBe(0);
      expect(fixture.journal.projection().outcome).toBe("rolled-back");
      expect(readFileSync(join(snapshotDir(fixture.plan.home, fixture.plan.id), "failed", "tree", "state", "data.txt"), "utf8")).toBe(
        "migrated",
      );
      expect(events(fixture).filter((event) => event === "data-restored")).toHaveLength(1);
    }, 60000);
  }

  test("offline recovery proves a completed home restore after death before its journal acknowledgement", async () => {
    const fixture = fixtures.create("migration-exit");
    expect(await fixtures.run(fixture, "home-restored")).not.toBe(0);
    expect(events(fixture)).not.toContain("data-restored");
    const failed = join(snapshotDir(fixture.plan.home, fixture.plan.id), "failed", "tree", "state", "data.txt");
    expect(readFileSync(failed, "utf8")).toBe("migrated");
    expect(await fixtures.run(fixture, "offline-recovery")).toBe(0);
    expect(fixture.journal.projection().outcome).toBe("rolled-back");
    expect(readFileSync(failed, "utf8")).toBe("migrated");
    expect(data(fixture)).toBe("old-accepted-work");
  }, 60000);

  for (const checkpoint of ["partial-move"]) {
    test(`offline recovery resumes a ledger-owned native ${checkpoint} without replacing failed evidence`, async () => {
      const fixture = fixtures.create("migration-exit");
      expect(await fixtures.run(fixture, checkpoint)).not.toBe(0);
      const failed = join(snapshotDir(fixture.plan.home, fixture.plan.id), "failed");
      expect(existsSync(join(failed, "restore-ledger.json"))).toBe(true);
      expect(events(fixture)).not.toContain("data-restored");
      const exit = await fixtures.run(fixture, "offline-recovery");
      if (exit !== 0) throw new Error(`offline recovery failed: ${fixture.stderr}; ${JSON.stringify(fixture.journal.events().slice(-3))}`);
      expect({ exit, stderr: fixture.stderr }).toEqual({ exit: 0, stderr: "" });
      expect(fixture.journal.projection().outcome).toBe("rolled-back");
      expect(readFileSync(join(failed, "tree", "state", "data.txt"), "utf8")).toBe("migrated");
      expect(readFileSync(join(failed, "tree", "arise.db-wal"), "utf8")).toBe("native candidate wal evidence");
      expect(data(fixture)).toBe("old-accepted-work");
    }, 60000);
  }

  test("death after enable-work before committed ACK resumes without data restore", async () => {
    const fixture = fixtures.create();
    expect(await fixtures.run(fixture, "enabled-work")).not.toBe(0);
    expect(["committing", "resuming"]).toContain(fixture.journal.projection().state);
    expect(data(fixture)).toBe("new-accepted-work");
    expect(await fixtures.run(fixture)).toBe(0);
    expect(fixture.journal.projection().outcome).toBe("committed");
    expect(events(fixture)).not.toContain("data-restored");
  }, 60000);

  test("a managed candidate descendant is reclaimed before rollback completes", async () => {
    const fixture = fixtures.create("orphan");
    expect(await fixtures.run(fixture)).toBe(0);
    expect(fixture.journal.projection().outcome).toBe("rolled-back");
    expect(data(fixture)).toBe("old-accepted-work");
    expect(existsSync(join(fixture.control, "orphan-ready"))).toBe(true);
    expect(events(fixture)).toContain("data-restored");
    const pid = Number(readFileSync(join(fixture.control, "orphan-ready"), "utf8"));
    expect(Number.isSafeInteger(pid) && pid > 1).toBe(true);
    const deadline = performance.now() + 5000;
    while (probeProcess(pid).status !== "dead" && performance.now() < deadline) await Bun.sleep(25);
    expect(probeProcess(pid).status).toBe("dead");
  }, 60000);

  test("two compiled workers in different homes cannot transact against the same installation", async () => {
    const fixture = fixtures.create();
    const other = fixtures.create();
    writeFileSync(other.planPath, JSON.stringify({ ...other.plan, dest: fixture.plan.dest }));
    const first = fixtures.run(fixture, "transaction-hold");
    try {
      const deadline = Date.now() + 3000;
      while (!existsSync(join(fixture.control, "transaction-ready")) && Date.now() < deadline) await Bun.sleep(10);
      expect(existsSync(join(fixture.control, "transaction-ready"))).toBe(true);
      expect(await fixtures.run(other, "transaction-probe")).not.toBe(0);
      expect(existsSync(join(other.plan.home, "state", "upgrade.lock"))).toBe(false);
      expect(data(fixture)).toBe("original");
    } finally {
      writeFileSync(join(fixture.control, "transaction-release"), "release");
      await first;
    }
    expect(await fixtures.run(other, "transaction-probe")).toBe(0);
  }, 60000);
});
