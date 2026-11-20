import { describe, expect, it } from "bun:test";
import { floor1, required, thresholdOf } from "./coverage.js";

describe("coverage thresholds", () => {
  it("uses per package thresholds", () => {
    expect(thresholdOf("core")).toBe(80);
    expect(thresholdOf("sdk")).toBe(90);
    expect(thresholdOf("server")).toBe(60);
  });

  it("ratchets from the baseline when present", () => {
    expect(required("server", {})).toBe(60);
    expect(required("cli", { cli: 43.9 })).toBeCloseTo(43.6, 5);
  });

  it("floors to one decimal", () => {
    expect(floor1(43.99)).toBe(43.9);
  });
});
