import { describe, expect, test } from "bun:test";
import { clampZoom, fitZoom, percent, stepZoom, ZOOM_MAX, ZOOM_MIN } from "./zoom";

describe("zoom", () => {
  test("clamps to range", () => {
    expect(clampZoom(10)).toBe(ZOOM_MAX);
    expect(clampZoom(0.01)).toBe(ZOOM_MIN);
    expect(clampZoom(Number.NaN)).toBe(1);
  });
  test("steps in and out", () => {
    expect(stepZoom(1, 1)).toBe(1.2);
    expect(stepZoom(1, -1)).toBe(0.83);
    expect(stepZoom(ZOOM_MAX, 1)).toBe(ZOOM_MAX);
  });
  test("fit never enlarges", () => {
    expect(fitZoom(500, 1000)).toBe(0.5);
    expect(fitZoom(2000, 1000)).toBe(1);
    expect(fitZoom(0, 1000)).toBe(1);
  });
  test("formats percent", () => {
    expect(percent(1.2)).toBe("120%");
  });
});
