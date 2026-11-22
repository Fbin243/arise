import { describe, expect, test } from "bun:test";
import { clampTo, parseEntry, stepBy } from "./stepper";

describe("stepBy", () => {
  test("moves one step", () => {
    expect(stepBy(14, 1, { min: 12, max: 20, step: 1 })).toBe(15);
    expect(stepBy(14, -1, { min: 12, max: 20, step: 1 })).toBe(13);
  });
  test("clamps at the bounds", () => {
    expect(stepBy(20, 1, { min: 12, max: 20, step: 1 })).toBe(20);
    expect(stepBy(12, -1, { min: 12, max: 20, step: 1 })).toBe(12);
  });
  test("snaps off-grid values to the next grid point", () => {
    expect(stepBy(170, 1, { min: 160, max: 360, step: 20 })).toBe(180);
    expect(stepBy(170, -1, { min: 160, max: 360, step: 20 })).toBe(160);
    expect(stepBy(180, 1, { min: 160, max: 360, step: 20 })).toBe(200);
  });
});

describe("clampTo", () => {
  test("limits to range", () => {
    expect(clampTo(5, 12, 20)).toBe(12);
    expect(clampTo(40, 12, 20)).toBe(20);
    expect(clampTo(15, 12, 20)).toBe(15);
  });
});

describe("parseEntry", () => {
  test("parses numbers and rejects junk", () => {
    expect(parseEntry(" 16 ")).toBe(16);
    expect(parseEntry("15.6")).toBe(16);
    expect(parseEntry("")).toBeNull();
    expect(parseEntry("abc")).toBeNull();
  });
});
