import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homeLockPath } from "../boot/home-lock.js";
import { snapshotDir } from "./backup.js";
import { NativeFixtures, type NativeCase } from "./native-fixtures/support.js";
import { readPlan, planPath, writePlan } from "./plan.js";
import { transactionLockPath } from "./transaction-lock.js";

const fixtures = new NativeFixtures();
beforeAll(async () => await fixtures.build(), 120000);
afterAll(async () => await fixtures.cleanup(), 30000);

async function waitFor(f: NativeCase, names: string[]): Promise<void> {
  const deadline = Date.now() + 10000;
  while (!names.some((name) => existsSync(join(f.control, name)))) {
    if (Date.now() >= deadline) {
      const failures = ["a", "b"].map((id) => {
        const path = join(f.control, `recover-refused-${id}`);
        return existsSync(path) ? readFileSync(path, "utf8") : "no refusal";
      });
      throw new Error(`native recovery barrier was not reached: ${names.join(", ")}; ${failures.join("; ")}`);
    }
    await Bun.sleep(10);
  }
}

test("barrier-ordered native recoverers cannot rotate or unlink the held winner's ownership", async () => {
  const f = fixtures.create();
  expect(await fixtures.run(f, "binary-renamed")).not.toBe(0);
  writePlan(f.plan);
  const pending = ["a", "b"].map((id) => fixtures.run(f, `offline-recovery-race-${id}`));
  await waitFor(f, ["recover-ready-a"]);
  await waitFor(f, ["recover-ready-b"]);
  writeFileSync(join(f.control, "recover-go-a"), "go");
  await waitFor(f, ["recover-held"]);
  const holder = readFileSync(join(f.control, "recover-held"), "utf8");
  expect(holder).toBe("a");
  const lock = readFileSync(transactionLockPath(f.plan.home), "utf8");
  const nonce = readPlan(planPath(f.plan.home, f.plan.id)).nonce;
  const gate = `${transactionLockPath(f.plan.home)}.gate`;
  const marker = readFileSync(gate, "utf8");
  const inode = lstatSync(`${gate}.sqlite`).ino;
  writeFileSync(join(f.control, "recover-go-b"), "go");
  await waitFor(f, ["recover-refused-b"]);
  expect(readFileSync(transactionLockPath(f.plan.home), "utf8")).toBe(lock);
  expect(readPlan(planPath(f.plan.home, f.plan.id)).nonce).toBe(nonce);
  expect(readFileSync(gate, "utf8")).toBe(marker);
  expect(lstatSync(`${gate}.sqlite`).ino).toBe(inode);
  expect(nonce).not.toBe(f.plan.nonce);
  expect(JSON.parse(lock).operation).toBe(f.plan.id);
  expect(JSON.parse(marker).protocol).toBe(2);
  writeFileSync(join(f.control, "recover-continue"), "continue");
  const results = await Promise.all(pending);
  expect(results.toSorted()).toEqual([0, 1]);
  expect(readPlan(planPath(f.plan.home, f.plan.id)).nonce).toBe(nonce);
  expect(f.journal.events().filter((event) => event.type === "data-restored")).toHaveLength(1);
  expect({ outcome: f.journal.projection().outcome, failure: f.journal.projection().last("recovery-required") }).toEqual({
    outcome: "rolled-back",
    failure: undefined,
  });
  expect(readFileSync(join(f.plan.home, "data.txt"), "utf8")).toBe("old-accepted-work");
  expect(readFileSync(join(snapshotDir(f.plan.home, f.plan.id), "failed", "tree", "data.txt"), "utf8")).toBe("original");
  expect(existsSync(transactionLockPath(f.plan.home))).toBe(false);
}, 60000);

test("competing native recoverers preserve post-commit data and never begin a restore", async () => {
  const f = fixtures.create();
  expect(await fixtures.run(f, "enabled-work")).not.toBe(0);
  expect(readFileSync(join(f.control, "killed-at"), "utf8")).toBe("enabled-work");
  expect(readFileSync(join(f.plan.home, "data.txt"), "utf8")).toBe("new-accepted-work");
  const results = await Promise.all([fixtures.run(f, "offline-recovery"), fixtures.run(f, "offline-recovery")]);
  expect(results.every((code) => code !== 0)).toBe(true);
  expect(readFileSync(join(f.plan.home, "data.txt"), "utf8")).toBe("new-accepted-work");
  expect(f.journal.events().some((event) => event.type === "data-restored")).toBe(false);
  expect(existsSync(join(snapshotDir(f.plan.home, f.plan.id), "failed"))).toBe(false);
}, 60000);

test("competing native recoverers preserve unknown home ownership and unacknowledged candidate data", async () => {
  const f = fixtures.create();
  expect(await fixtures.run(f, "binary-renamed")).not.toBe(0);
  const marker = homeLockPath(f.plan.home);
  writeFileSync(marker, "unknown owner evidence");
  writeFileSync(join(f.plan.home, "data.txt"), "potentially accepted unknown-writer data");
  const results = await Promise.all([fixtures.run(f, "offline-recovery"), fixtures.run(f, "offline-recovery")]);
  expect(results.every((code) => code !== 0)).toBe(true);
  expect(readFileSync(marker, "utf8")).toBe("unknown owner evidence");
  expect(readFileSync(join(f.plan.home, "data.txt"), "utf8")).toBe("potentially accepted unknown-writer data");
  expect(f.journal.events().some((event) => event.type === "data-restored")).toBe(false);
  expect(existsSync(join(snapshotDir(f.plan.home, f.plan.id), "failed"))).toBe(false);
}, 60000);
