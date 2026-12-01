import { describe, expect, test } from "bun:test";
import { MaintenanceGate, type MaintenancePort, blockedDuringMaintenance } from "./maintenance.js";

function port(quiet: () => Promise<boolean> = () => Promise.resolve(true)) {
  const calls: string[] = [];
  const impl: MaintenancePort = {
    pause: () => calls.push("pause"),
    resume: () => calls.push("resume"),
    activity: () => ({ running: 1, queued: 2, jobs: 3 }),
    quiet,
  };
  return { impl, calls };
}

describe("MaintenanceGate", () => {
  test("begin pauses once and refuses a second operation", () => {
    const { impl, calls } = port();
    const gate = new MaintenanceGate(impl);
    expect(gate.begin("op1")).toBe(true);
    expect(gate.begin("op2")).toBe(false);
    expect(gate).toMatchObject({ phase: "draining", operation: "op1", active: true });
    expect(calls).toEqual(["pause"]);
  });

  test("a drained gate holds maintenance until released by the same operation", async () => {
    const { impl, calls } = port();
    const gate = new MaintenanceGate(impl);
    gate.begin("op1");
    expect(await gate.drain("op1", 100)).toEqual({ drained: true, activity: { running: 1, queued: 2, jobs: 3 } });
    expect(gate.phase).toBe("maintenance");
    expect(gate.release("other")).toBe(false);
    expect(gate.phase).toBe("maintenance");
    expect(gate.release("op1")).toBe(true);
    expect(gate).toMatchObject({ phase: "running", active: false, operation: null });
    expect(calls).toEqual(["pause", "resume"]);
  });

  test("a drain that times out stays draining so the caller can abort and resume", async () => {
    const { impl, calls } = port(() => Promise.resolve(false));
    const gate = new MaintenanceGate(impl);
    gate.begin("op1");
    expect((await gate.drain("op1", 1)).drained).toBe(false);
    expect(gate.phase).toBe("draining");
    gate.release("op1");
    expect(calls).toEqual(["pause", "resume"]);
    expect(gate.active).toBe(false);
  });

  test("draining for the wrong operation does nothing", async () => {
    const { impl } = port();
    const gate = new MaintenanceGate(impl);
    expect((await gate.drain("op1", 1)).drained).toBe(false);
    gate.begin("op1");
    expect((await gate.drain("op2", 1)).drained).toBe(false);
  });

  test("a candidate can boot already in maintenance and is released exactly once", () => {
    const { impl, calls } = port();
    const gate = new MaintenanceGate(impl);
    gate.holdAtBoot("op9");
    expect(gate.active).toBe(true);
    expect(gate.begin("x")).toBe(false);
    expect(gate.release("op9")).toBe(true);
    expect(gate.release("op9")).toBe(false);
    expect(calls).toEqual(["pause", "resume"]);
    expect(gate.activity().running).toBe(1);
  });

  test("async release remains closed until resume is acknowledged and deduplicates callers", async () => {
    const { impl, calls } = port();
    let ack: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      ack = resolve;
    });
    impl.resumeAsync = () => {
      calls.push("resumeAsync");
      return pending;
    };
    const gate = new MaintenanceGate(impl);
    gate.holdAtBoot("op");
    const one = gate.releaseAsync("op");
    expect(gate.releaseAsync("op")).toBe(one);
    await Promise.resolve();
    expect(gate.active).toBe(true);
    expect(gate.release("op")).toBe(false);
    ack();
    expect(await one).toBe(true);
    expect(await gate.releaseAsync("op")).toBe(false);
    expect(calls).toEqual(["pause", "resumeAsync"]);
  });

  test("failed async resume preserves the maintenance holder and allows a retry", async () => {
    const { impl } = port();
    impl.resumeAsync = () => Promise.reject(new Error("no ACK"));
    const gate = new MaintenanceGate(impl);
    gate.holdAtBoot("op");
    await expect(gate.releaseAsync("op")).rejects.toThrow("no ACK");
    expect(gate).toMatchObject({ active: true, operation: "op" });
    impl.resumeAsync = () => Promise.resolve();
    expect(await gate.releaseAsync("op")).toBe(true);
  });

  test("boot hold is idempotent but cannot steal an existing holder", () => {
    const { impl, calls } = port();
    const gate = new MaintenanceGate(impl);
    gate.holdAtBoot("op");
    gate.holdAtBoot("op");
    expect(() => gate.holdAtBoot("other")).toThrow("already held");
    expect(calls).toEqual(["pause"]);
  });
});

test("only reads, upgrade control, STOP and login stay open during maintenance", () => {
  expect(blockedDuringMaintenance("GET", "/api/quests")).toBe(false);
  expect(blockedDuringMaintenance("POST", "/api/requests")).toBe(true);
  expect(blockedDuringMaintenance("PUT", "/api/agents/x")).toBe(true);
  expect(blockedDuringMaintenance("POST", "/api/restart")).toBe(true);
  expect(blockedDuringMaintenance("POST", "/api/resume")).toBe(true);
  expect(blockedDuringMaintenance("POST", "/api/stop")).toBe(false);
  expect(blockedDuringMaintenance("POST", "/api/upgrade/apply")).toBe(false);
  expect(blockedDuringMaintenance("POST", "/api/dashboard/login")).toBe(false);
  expect(blockedDuringMaintenance("POST", "/api/upgradefoo")).toBe(true);
});
