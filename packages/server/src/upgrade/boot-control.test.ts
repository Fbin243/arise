import { describe, expect, test } from "bun:test";
import { UpgradeBootControl } from "./boot-control.js";
import type { Readiness } from "./worker-types.js";

function fixture() {
  const state = { starts: 0, holds: 0, canCommit: true };
  const readiness: Readiness = {
    phase: "maintenance",
    operation: "op1",
    proof: "proof",
    bootId: "boot",
    productVersion: "1.1.0",
    buildId: "build",
    schemaIndex: 1,
    integrity: "ok",
    problems: [],
    assetsOk: true,
  };
  const deps = {
    boot: { operation: "op1", nonce: "secret-nonce" },
    readiness: () => readiness,
    activate: () => {
      state.starts++;
      return Promise.resolve();
    },
    hold: () => {
      state.holds++;
      return Promise.resolve();
    },
    canCommit: () => state.canCommit,
  };
  return { state, deps, control: new UpgradeBootControl(deps) };
}

describe("upgrade boot control", () => {
  test("nonce, operation and durable decision are required before activation", async () => {
    const f = fixture();
    expect(await f.control.commit({ operation: "op1", nonce: "wrong" })).toBe(false);
    expect(await f.control.commit({ operation: "other", nonce: "secret-nonce" })).toBe(false);
    f.state.canCommit = false;
    expect(await f.control.commit({ operation: "op1", nonce: "secret-nonce" })).toBe(false);
    expect(f.state.starts).toBe(0);
    expect(f.control.readiness().phase).toBe("maintenance");
  });

  test("concurrent commit retries activate exactly once", async () => {
    const f = fixture();
    const request = { operation: "op1", nonce: "secret-nonce" };
    expect(await Promise.all([f.control.commit(request), f.control.commit(request)])).toEqual([true, true]);
    expect(f.state.starts).toBe(1);
    expect(await f.control.hold(request)).toBe(true);
    expect(f.state.holds).toBe(1);
    expect(await f.control.commit(request)).toBe(false);
  });

  test("a failed activation cannot be repeated and holding still works", async () => {
    const f = fixture();
    f.deps.activate = () => {
      f.state.starts++;
      return Promise.reject(new Error("failed after enabling"));
    };
    const request = { operation: "op1", nonce: "secret-nonce" };
    await expect(f.control.commit(request)).rejects.toThrow("failed after enabling");
    expect(await f.control.commit(request)).toBe(false);
    expect(f.state.starts).toBe(1);
    expect(await f.control.hold(request)).toBe(true);
    expect(f.state.holds).toBe(2);
    expect(await f.control.hold({ ...request, nonce: "other" })).toBe(false);
  });

  test("a normal boot exposes readiness without accepting worker commands", async () => {
    const f = fixture();
    const normal = new UpgradeBootControl({ ...f.deps, boot: undefined });
    expect(await normal.commit({ operation: "op1", nonce: "secret-nonce" })).toBe(false);
    expect(await normal.hold({ operation: "op1", nonce: "secret-nonce" })).toBe(false);
  });
});
