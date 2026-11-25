import { describe, expect, it } from "bun:test";
import { DEFAULT_THRESHOLD, meetsFloor, thresholdOf } from "./coverage.js";

describe("coverage floors", () => {
  it("uses fixed package thresholds", () => {
    expect(thresholdOf("core")).toBe(80);
    expect(thresholdOf("sdk")).toBe(90);
    expect(thresholdOf("server")).toBe(DEFAULT_THRESHOLD);
    expect(thresholdOf("adapters")).toBe(60);
  });

  it("applies the 60 floor to cli and dashboard with no exception", () => {
    expect(thresholdOf("cli")).toBe(60);
    expect(thresholdOf("dashboard")).toBe(60);
    expect(meetsFloor("cli", 59.9)).toBe(false);
    expect(meetsFloor("dashboard", 57.4)).toBe(false);
    expect(meetsFloor("dashboard", 60)).toBe(true);
  });

  it("fails core below 80 and sdk below 90", () => {
    expect(meetsFloor("core", 98.1)).toBe(true);
    expect(meetsFloor("core", 80)).toBe(true);
    expect(meetsFloor("core", 79.9)).toBe(false);
    expect(meetsFloor("sdk", 90)).toBe(true);
    expect(meetsFloor("sdk", 89.9)).toBe(false);
    expect(meetsFloor("server", 60)).toBe(true);
    expect(meetsFloor("server", 59.9)).toBe(false);
  });

  it("refuses --update so floors cannot rise automatically", async () => {
    const proc = Bun.spawn(["bun", "scripts/coverage.ts", "--update"], { stderr: "pipe", stdout: "pipe" });
    expect(await proc.exited).toBe(1);
    expect(await new Response(proc.stderr).text()).toContain("are not raised automatically");
  });
});
