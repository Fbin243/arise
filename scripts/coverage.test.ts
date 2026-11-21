import { describe, expect, it } from "bun:test";
import { DEFAULT_THRESHOLD, LEGACY_EXCEPTIONS, floorOf, meetsFloor, thresholdOf } from "./coverage.js";

describe("coverage floors", () => {
  it("uses fixed package thresholds", () => {
    expect(thresholdOf("core")).toBe(80);
    expect(thresholdOf("sdk")).toBe(90);
    expect(thresholdOf("server")).toBe(DEFAULT_THRESHOLD);
    expect(thresholdOf("adapters")).toBe(60);
  });

  it("lets core 98.1 pass the 80 floor and fails below 80", () => {
    expect(meetsFloor("core", 98.1)).toBe(true);
    expect(meetsFloor("core", 80)).toBe(true);
    expect(meetsFloor("core", 79.9)).toBe(false);
    expect(floorOf("core", { core: 98.5 })).toBe(80);
  });

  it("keeps sdk at 90 and other packages at 60", () => {
    expect(meetsFloor("sdk", 90)).toBe(true);
    expect(meetsFloor("sdk", 89.9)).toBe(false);
    expect(meetsFloor("server", 60)).toBe(true);
    expect(meetsFloor("server", 59.9)).toBe(false);
    expect(floorOf("sdk", { sdk: 99.2 })).toBe(90);
    expect(floorOf("server", { server: 79.4 })).toBe(60);
  });

  it("keeps P6 cli and dashboard exception floors and does not raise them", () => {
    expect(LEGACY_EXCEPTIONS).toEqual({ cli: 44.2, dashboard: 57.4 });
    expect(floorOf("cli")).toBeCloseTo(43.9);
    expect(floorOf("dashboard")).toBeCloseTo(57.1);
    expect(meetsFloor("cli", 44.2)).toBe(true);
    expect(meetsFloor("cli", 43.8)).toBe(false);
    expect(meetsFloor("dashboard", 57.2)).toBe(true);
    expect(meetsFloor("dashboard", 57.0)).toBe(false);
    expect(meetsFloor("cli", 80)).toBe(true);
    expect(floorOf("cli")).toBeCloseTo(43.9);
  });

  it("refuses --update so floors cannot rise automatically", async () => {
    const proc = Bun.spawn(["bun", "scripts/coverage.ts", "--update"], { stderr: "pipe", stdout: "pipe" });
    expect(await proc.exited).toBe(1);
    expect(await new Response(proc.stderr).text()).toContain("are not raised automatically");
  });
});
