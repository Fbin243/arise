import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MaintenanceGate } from "../app/maintenance.js";
import { createIdentity } from "./identity.js";
import { cancelDesktop, desktopBoot, desktopCanCommit, desktopHandoff, prepareDesktop, sealDesktop } from "./desktop-handoff.js";
import { writeAtomic } from "./fsio.js";
import { proofOf, type Readiness } from "./worker-types.js";

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function fixture(quiet: () => Promise<boolean> = () => Promise.resolve(true)) {
  const home = mkdtempSync(join(tmpdir(), "arise-desktop-handoff-"));
  homes.push(home);
  const calls: string[] = [];
  const gate = new MaintenanceGate({
    pause: () => calls.push("pause"),
    resume: () => calls.push("resume"),
    activity: () => ({ running: 0, queued: 2, jobs: 0 }),
    quiet,
  });
  const handoff = {
    operation: "desktop-test",
    nonce: "n".repeat(64),
    phase: "prepared",
    current: { version: "1.0.0", buildId: "old-build" },
    target: { version: "2.0.0", buildId: "new-build" },
    retainedPackage: "/isolated/previous.app",
  };
  const path = join(home, "state", "desktop-upgrade.json");
  const save = (phase: string) => writeAtomic(path, JSON.stringify({ ...handoff, phase }), 0o600);
  save("prepared");
  const identity = createIdentity(undefined, {
    kind: "desktop-sidecar",
    applyMechanism: "desktop",
    canApply: true,
    reason: "desktop-shell",
    destination: "/isolated/Arise.app/Contents/MacOS/arise",
    manual: null,
  });
  identity.productVersion = handoff.current.version;
  identity.buildId = handoff.current.buildId;
  return { home, gate, calls, handoff, path, save, identity };
}

function ready(f: ReturnType<typeof fixture>): Readiness {
  return {
    phase: "maintenance",
    operation: f.handoff.operation,
    bootId: "candidate-boot",
    proof: proofOf(f.handoff.nonce, "candidate-boot"),
    productVersion: "2.0.0",
    buildId: "new-build",
    schemaIndex: 1,
    integrity: "ok",
    problems: [],
    assetsOk: true,
  };
}

test("preparation pauses new work and waits for running work before durably acknowledging drain", async () => {
  const quiet = Promise.withResolvers<boolean>();
  const f = fixture(() => quiet.promise);
  const draining = prepareDesktop(f, f.handoff.nonce);
  expect(f.gate.phase).toBe("draining");
  expect(desktopHandoff(f.home)?.phase).toBe("prepared");
  expect(f.calls).toEqual(["pause"]);
  expect(await prepareDesktop(f, f.handoff.nonce)).toBe(false);
  quiet.resolve(true);
  expect(await draining).toBe(true);
  expect(f.gate.phase).toBe("maintenance");
  expect(desktopHandoff(f.home)).toMatchObject({ phase: "drained", retainedPackage: "/isolated/previous.app" });
  expect(await cancelDesktop(f, "wrong-nonce")).toBe(false);
  expect(await cancelDesktop(f, f.handoff.nonce)).toBe(true);
  expect(f.calls).toEqual(["pause", "resume"]);
  expect(desktopBoot(f.home)).toBeUndefined();
});

test("timeouts and errors cancel the durable handoff and resume work without stopping a daemon", async () => {
  const timeout = fixture(() => Promise.resolve(false));
  expect(await prepareDesktop(timeout, timeout.handoff.nonce)).toBe(false);
  expect(timeout.gate.phase).toBe("running");
  expect(desktopHandoff(timeout.home)?.phase).toBe("cancelled");
  const failure = fixture(() => Promise.reject(new Error("quiet failed")));
  await expect(prepareDesktop(failure, failure.handoff.nonce)).rejects.toThrow("quiet failed");
  expect(failure.calls).toEqual(["pause", "resume"]);
  expect(desktopBoot(failure.home)).toBeUndefined();
});

test("cancelling an in-flight drain cannot be overwritten by late completion", async () => {
  const quiet = Promise.withResolvers<boolean>();
  const f = fixture(() => quiet.promise);
  const request = prepareDesktop(f, f.handoff.nonce);
  expect(await cancelDesktop(f, f.handoff.nonce)).toBe(true);
  quiet.resolve(true);
  expect(await request).toBe(false);
  expect(desktopHandoff(f.home)?.phase).toBe("cancelled");
  expect(f.gate.phase).toBe("running");
});

test("sealing drain makes UI cancellation unable to race sidecar shutdown", async () => {
  const f = fixture();
  expect(sealDesktop(f, f.handoff.nonce)).toBe(false);
  expect(await prepareDesktop(f, f.handoff.nonce)).toBe(true);
  expect(sealDesktop(f, "wrong")).toBe(false);
  expect(sealDesktop(f, f.handoff.nonce)).toBe(true);
  expect(desktopHandoff(f.home)?.phase).toBe("stopping");
  expect(await cancelDesktop(f, f.handoff.nonce)).toBe(false);
  expect(f.gate.phase).toBe("maintenance");
  expect(await cancelDesktop(f, f.handoff.nonce, true)).toBe(true);
  expect(f.gate.phase).toBe("running");
});

test("another operation, unknown ownership and wrong nonces cannot pause or release work", async () => {
  const f = fixture();
  expect(await prepareDesktop(f, "wrong")).toBe(false);
  f.identity.buildId = "changed-build";
  expect(await prepareDesktop(f, f.handoff.nonce)).toBe(false);
  f.identity.buildId = f.handoff.current.buildId;
  f.identity.installation.applyMechanism = "daemon";
  expect(await prepareDesktop(f, f.handoff.nonce)).toBe(false);
  f.identity.installation.applyMechanism = "desktop";
  f.identity.installation.canApply = false;
  expect(await prepareDesktop(f, f.handoff.nonce)).toBe(false);
  f.identity.installation.canApply = true;
  f.identity.installation.kind = "standalone-binary";
  expect(await prepareDesktop(f, f.handoff.nonce)).toBe(false);
  expect(f.calls).toEqual([]);
  f.gate.begin("other");
  expect(await cancelDesktop(f, f.handoff.nonce)).toBe(false);
  expect(f.gate.operation).toBe("other");
  expect(desktopHandoff(f.home)?.phase).toBe("prepared");
});

test("boot holds unfinished handoffs but never terminal outcomes", () => {
  const f = fixture();
  for (const phase of ["prepared", "drained", "swapped", "checking", "restoring", "recovery-required"]) {
    f.save(phase);
    expect(desktopBoot(f.home)).toEqual({ operation: f.handoff.operation, nonce: f.handoff.nonce });
  }
  for (const phase of ["committed", "rolled-back", "cancelled"]) {
    f.save(phase);
    expect(desktopBoot(f.home)).toBeUndefined();
  }
  rmSync(f.path);
  expect(desktopBoot(f.home)).toBeUndefined();
});

test("commit requires the exact durable decision, boot proof, healthy assets and version/build identity", () => {
  const f = fixture();
  const boot = { operation: f.handoff.operation, nonce: f.handoff.nonce };
  expect(desktopCanCommit(f.home, boot, ready(f))).toBe(false);
  f.save("committing");
  expect(desktopCanCommit(f.home, boot, ready(f))).toBe(true);
  for (const bad of [
    { phase: "running" as const },
    { operation: "desktop-other" },
    { proof: "wrong" },
    { productVersion: "3.0.0" },
    { buildId: "wrong" },
    { assetsOk: false },
    { integrity: "corrupt" },
    { problems: ["missing configuration"] },
  ])
    expect(desktopCanCommit(f.home, boot, { ...ready(f), ...bad })).toBe(false);
  expect(desktopCanCommit(f.home, { ...boot, nonce: "wrong" }, ready(f))).toBe(false);
  expect(desktopCanCommit(f.home, { ...boot, operation: "desktop-other" }, ready(f))).toBe(false);
  f.save("restoring");
  expect(desktopCanCommit(f.home, boot, ready(f))).toBe(false);
  expect(desktopCanCommit(f.home, boot, { ...ready(f), productVersion: "1.0.0", buildId: "old-build" })).toBe(true);
  f.save("rollback-committing");
  expect(desktopCanCommit(f.home, boot, { ...ready(f), productVersion: "1.0.0", buildId: "old-build" })).toBe(true);
});

test("handoffs reject symlinks, public permissions, unknown phases, invalid and oversized files", () => {
  const f = fixture();
  chmodSync(f.path, 0o644);
  expect(() => desktopHandoff(f.home)).toThrow("private");
  chmodSync(f.path, 0o600);
  f.save("unknown");
  expect(() => desktopHandoff(f.home)).toThrow();
  writeFileSync(f.path, "invalid");
  expect(() => desktopHandoff(f.home)).toThrow();
  writeFileSync(f.path, "x".repeat(65_537));
  expect(() => desktopHandoff(f.home)).toThrow("private");
  rmSync(f.path);
  const other = join(f.home, "other");
  writeFileSync(other, JSON.stringify(f.handoff), { mode: 0o600 });
  symlinkSync(other, f.path);
  expect(() => desktopHandoff(f.home)).toThrow();
  rmSync(f.path);
  mkdirSync(f.path);
  expect(() => desktopHandoff(f.home)).toThrow("private");
});
