import { describe, expect, it } from "bun:test";
import { INITIAL, type Status, parseStatus, reduce } from "./status.js";

describe("parseStatus", () => {
  it("accepts the three kinds the shell sends", () => {
    expect(parseStatus({ kind: "ready" })).toEqual({ kind: "ready" });
    expect(parseStatus({ kind: "starting", step: "spawning" })).toEqual({ kind: "starting", step: "spawning" });
    expect(parseStatus({ kind: "failed", reason: "port_busy", detail: "busy", port: 7777 })).toEqual({
      kind: "failed",
      reason: "port_busy",
      detail: "busy",
      port: 7777,
    });
  });

  it("fills missing failure fields", () => {
    expect(parseStatus({ kind: "failed", reason: "timeout", port: null })).toEqual({
      kind: "failed",
      reason: "timeout",
      detail: "",
      port: undefined,
    });
  });

  it("rejects unknown payloads", () => {
    expect(parseStatus(undefined)).toBeUndefined();
    expect(parseStatus("ready")).toBeUndefined();
    expect(parseStatus({ kind: "other" })).toBeUndefined();
    expect(parseStatus({ kind: "starting", step: "dancing" })).toBeUndefined();
    expect(parseStatus({ kind: "failed", reason: "boom" })).toBeUndefined();
  });
});

describe("reduce", () => {
  const failed: Status = { kind: "failed", reason: "spawn_error", detail: "x", port: undefined };

  it("follows the status the shell reports", () => {
    expect(reduce(INITIAL, { type: "status", status: { kind: "ready" } })).toEqual({ kind: "ready" });
    expect(reduce({ kind: "ready" }, { type: "status", status: failed })).toEqual(failed);
  });

  it("returns to starting on retry only from a failure", () => {
    expect(reduce(failed, { type: "retry" })).toEqual(INITIAL);
    expect(reduce({ kind: "ready" }, { type: "retry" })).toEqual({ kind: "ready" });
  });
});
