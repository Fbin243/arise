import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, linkSync, lstatSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { NativeFixtures, type NativeCase } from "./native-fixtures/support.js";
import { acquireRecoveryTransaction, acquireTransaction, transactionLockPath } from "./transaction-lock.js";

const fixtures = new NativeFixtures();
type MutexChild = Bun.Subprocess<"ignore", "pipe", "pipe">;
const children: MutexChild[] = [];
const startupTimeoutMs = 35_000;
const acquisitionTimeoutMs = 20_000;
const Result = z.object({ ok: z.boolean(), owner: z.string().optional(), error: z.string().optional() });
beforeAll(async () => {
  await fixtures.build();
}, 60_000);
afterAll(async () => {
  for (const child of children) child.kill("SIGKILL");
  await Promise.all(children.map((child) => child.exited));
  await fixtures.cleanup();
}, 30_000);

function start(fixture: NativeCase, mode: string, name: string): MutexChild {
  const child = Bun.spawn([join(fixtures.root, "mutex"), fixture.planPath, fixture.control, mode, name], {
    cwd: fixture.root,
    env: { PATH: "/usr/bin:/bin", HOME: fixture.root, TMPDIR: fixture.root },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 120_000,
    killSignal: "SIGKILL",
  });
  children.push(child);
  return child;
}

async function wait(path: string, child: MutexChild, timeoutMs = startupTimeoutMs): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!existsSync(path)) {
    if (child.exitCode !== null || child.signalCode !== null) {
      if (existsSync(path)) return;
      const stderr = await new Response(child.stderr).text();
      throw new Error(`mutex fixture exited (${String(child.signalCode ?? child.exitCode)}) before ${path}: ${stderr.trim()}`);
    }
    if (performance.now() >= deadline) throw new Error(`mutex fixture barrier timed out: ${path}`);
    await Bun.sleep(5);
  }
}

async function result(fixture: NativeCase, name: string, child: MutexChild, timeoutMs = startupTimeoutMs) {
  const path = join(fixture.control, `${name}-result`);
  await wait(path, child, timeoutMs);
  return Result.parse(JSON.parse(readFileSync(path, "utf8")));
}

async function compete(fixture: NativeCase, modes: string[]) {
  const participants = modes.map((mode, index) => ({ name: `participant-${String(index)}`, mode }));
  const winner = participants.find((participant) => participant.mode !== "legacy");
  if (winner === undefined) throw new Error("fixture requires a cooperating winner");
  const owner = start(fixture, winner.mode, winner.name);
  await wait(join(fixture.control, `${winner.name}-ready`), owner);
  writeFileSync(join(fixture.control, `${winner.name}-go`), "go");
  const ownerResult = await result(fixture, winner.name, owner, acquisitionTimeoutMs);
  if (!ownerResult.ok) throw new Error(`controlled mutex winner failed: ${ownerResult.error ?? "unknown error"}`);
  const processes = participants.map(({ name, mode }) => ({ name, child: name === winner.name ? owner : start(fixture, mode, name) }));
  const contenders = processes.filter(({ child }) => child !== owner);
  await Promise.all(contenders.map(({ name, child }) => wait(join(fixture.control, `${name}-ready`), child)));
  for (const { name } of contenders) writeFileSync(join(fixture.control, `${name}-go`), "go");
  const outcomes = await Promise.all(
    processes.map(({ name, child }) => (child === owner ? ownerResult : result(fixture, name, child, acquisitionTimeoutMs))),
  );
  const winners = outcomes.filter((outcome) => outcome.ok);
  if (winners.length !== 1) throw new Error(`unexpected mutex competition outcomes: ${JSON.stringify(outcomes)}`);
  expect(winners).toHaveLength(1);
  expect(readFileSync(transactionLockPath(fixture.plan.home), "utf8")).toBe(winners[0]?.owner ?? "");
  expect(outcomes.filter((outcome) => !outcome.ok)).toHaveLength(modes.length - 1);
  writeFileSync(join(fixture.control, "mutex-release"), "release");
  expect(await Promise.all(processes.map(({ child }) => child.exited))).toEqual(processes.map(() => 0));
  expect(existsSync(transactionLockPath(fixture.plan.home))).toBe(false);
  return outcomes;
}

test("compiled normal acquisition and two competing recoverers preserve the single held winner", async () => {
  const fixture = fixtures.create();
  const outcomes = await compete(fixture, ["normal", "recover", "recover"]);
  const prepared = join(fixture.control, "mutex-prepared");
  const count = existsSync(prepared) ? readFileSync(prepared, "utf8").trim().split("\n").length : 0;
  expect(count).toBe(outcomes[0]?.ok ? 0 : 1);
}, 120_000);

test("reports a compiled mutex fixture startup error before the ready barrier times out", async () => {
  const fixture = fixtures.create();
  const child = start({ ...fixture, planPath: join(fixture.control, "missing-plan.json") }, "normal", "broken");
  await expect(wait(join(fixture.control, "broken-ready"), child)).rejects.toThrow(/mutex fixture exited.*before[\s\S]*ENOENT/);
}, 90_000);

test("reports a terminated mutex fixture after readiness without waiting for a result timeout", async () => {
  const fixture = fixtures.create();
  const child = start(fixture, "normal", "terminated");
  await wait(join(fixture.control, "terminated-ready"), child);
  child.kill("SIGKILL");
  await child.exited;
  await expect(result(fixture, "terminated", child)).rejects.toThrow(/mutex fixture exited \(SIGKILL\) before .*terminated-result/);
}, 90_000);

test("compiled legacy acquisition cannot race in-place promotion by competing recoverers", async () => {
  const fixture = fixtures.create();
  const gates = [`${transactionLockPath(fixture.plan.home)}.gate`, join(dirname(fixture.plan.dest), ".arise-upgrade.lock.gate")];
  const inodes = gates.map((gate) => {
    writeFileSync(gate, JSON.stringify({ pid: process.pid, startId: "former-start", token: "old", operation: fixture.plan.id }), {
      mode: 0o600,
    });
    return lstatSync(gate).ino;
  });
  const outcomes = await compete(fixture, ["legacy", "recover", "recover"]);
  expect(outcomes[0]?.ok).toBe(false);
  expect(readFileSync(join(fixture.control, "mutex-prepared"), "utf8").trim().split("\n")).toHaveLength(1);
  for (const [index, gate] of gates.entries()) {
    expect(lstatSync(gate).ino).toBe(inodes[index] ?? -1);
    expect(() => openSync(gate, "wx", 0o600)).toThrow();
  }
}, 120_000);

test("compiled mutex fixture publishes a complete result without modifying the previous result file", async () => {
  const fixture = fixtures.create();
  const path = join(fixture.control, "holder-result");
  const previous = join(fixture.control, "previous-result");
  const priorResult = JSON.stringify({ ok: false });
  writeFileSync(path, priorResult);
  linkSync(path, previous);
  writeFileSync(join(fixture.control, "holder-release"), "release");

  const child = start(fixture, "before-marker", "holder");
  expect(await child.exited).toBe(0);
  expect((await result(fixture, "holder", child)).ok).toBe(true);
  expect(readFileSync(previous, "utf8")).toBe(priorResult);
}, 60_000);

for (const mode of ["before-marker", "after-marker", "empty-marker", "legacy-marker", "close-before", "close-after"]) {
  test(`compiled holder death at ${mode} releases only kernel ownership and preserves marker evidence`, async () => {
    const fixture = fixtures.create();
    const gate = `${transactionLockPath(fixture.plan.home)}.gate`;
    const child = start(fixture, mode, "holder");
    expect((await result(fixture, "holder", child)).ok).toBe(true);
    const inode = lstatSync(`${gate}.sqlite`).ino;
    if (mode === "close-after") {
      acquireTransaction(fixture.plan)();
    } else {
      expect(() => acquireRecoveryTransaction(fixture.plan, () => {})).toThrow();
    }
    const marker = existsSync(gate) ? readFileSync(gate, "utf8") : undefined;
    const markerInode = existsSync(gate) ? lstatSync(gate).ino : undefined;
    child.kill("SIGKILL");
    await child.exited;
    if (mode === "empty-marker") {
      expect(() => acquireRecoveryTransaction(fixture.plan, () => {})).toThrow();
      expect(readFileSync(gate, "utf8")).toBe(marker ?? "");
      expect(existsSync(transactionLockPath(fixture.plan.home))).toBe(false);
    } else {
      if (mode === "legacy-marker") expect(() => acquireTransaction(fixture.plan)).toThrow("explicit recovery");
      acquireRecoveryTransaction(fixture.plan, () => {})();
      expect(JSON.parse(readFileSync(gate, "utf8")).protocol).toBe(2);
    }
    expect(lstatSync(`${gate}.sqlite`).ino).toBe(inode);
    if (markerInode !== undefined) expect(lstatSync(gate).ino).toBe(markerInode);
  }, 60_000);
}

test("compiled acquisitions from two homes sharing one installation cannot overlap", async () => {
  const first = fixtures.create();
  const second = fixtures.create();
  const secondPlan = { ...second.plan, dest: first.plan.dest };
  writeFileSync(second.planPath, JSON.stringify(secondPlan));
  const owner = start(first, "normal", "first");
  await wait(join(first.control, "first-ready"), owner);
  writeFileSync(join(first.control, "first-go"), "go");
  expect((await result(first, "first", owner, acquisitionTimeoutMs)).ok).toBe(true);
  const contender = start(second, "recover", "second");
  await wait(join(second.control, "second-ready"), contender);
  writeFileSync(join(second.control, "second-go"), "go");
  expect((await result(second, "second", contender, acquisitionTimeoutMs)).ok).toBe(false);
  expect(existsSync(transactionLockPath(second.plan.home))).toBe(false);
  writeFileSync(join(first.control, "mutex-release"), "release");
  expect(await Promise.all([owner.exited, contender.exited])).toEqual([0, 0]);
  acquireTransaction(secondPlan)();
  expect(existsSync(transactionLockPath(second.plan.home))).toBe(false);
}, 120_000);

test("simultaneous fail-fast acquirers admit at most one owner and all-busy rounds remain safely retryable", async () => {
  const fixture = fixtures.create();
  const participants = ["normal", "recover", "recover"].map((mode, index) => ({ mode, name: `simultaneous-${String(index)}` }));
  const processes = participants.map(({ mode, name }) => ({ name, child: start(fixture, mode, name) }));
  await Promise.all(processes.map(({ name, child }) => wait(join(fixture.control, `${name}-ready`), child)));
  for (const participant of participants) writeFileSync(join(fixture.control, `${participant.name}-go`), "go");
  const outcomes = await Promise.all(processes.map(({ name, child }) => result(fixture, name, child, acquisitionTimeoutMs)));
  const winners = outcomes.filter((outcome) => outcome.ok);
  expect(winners.length <= 1).toBe(true);
  if (winners.length === 1) {
    expect(readFileSync(transactionLockPath(fixture.plan.home), "utf8")).toBe(winners[0]?.owner ?? "");
  } else {
    expect(outcomes.every((outcome) => outcome.error?.includes("database is locked"))).toBe(true);
    expect(existsSync(transactionLockPath(fixture.plan.home))).toBe(false);
    expect(existsSync(join(fixture.control, "mutex-prepared"))).toBe(false);
  }
  writeFileSync(join(fixture.control, "mutex-release"), "release");
  expect(await Promise.all(processes.map(({ child }) => child.exited))).toEqual([0, 0, 0]);
  acquireRecoveryTransaction(fixture.plan, () => {})();
  expect(existsSync(transactionLockPath(fixture.plan.home))).toBe(false);
}, 120_000);
