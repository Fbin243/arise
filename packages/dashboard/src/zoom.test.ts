import { describe, expect, it } from "bun:test";
import { clampZoom, fitView, MAX_ZOOM, MIN_ZOOM, pathOf, revealView, zoomAt } from "./zoom";

describe("zoom", () => {
  it("clamps zoom", () => {
    expect(clampZoom(10)).toBe(MAX_ZOOM);
    expect(clampZoom(0.01)).toBe(MIN_ZOOM);
  });

  it("keeps the point under the cursor fixed", () => {
    const v = zoomAt({ k: 1, x: 10, y: 20 }, 2, 100, 100);
    expect((100 - v.x) / v.k).toBeCloseTo((100 - 10) / 1);
    expect((100 - v.y) / v.k).toBeCloseTo((100 - 20) / 1);
  });

  it("fits and centres without upscaling", () => {
    const v = fitView({ width: 500, height: 200 }, { w: 1000, h: 600 });
    expect(v.k).toBe(1);
    expect(v.x).toBe(250);
    expect(fitView({ width: 2000, height: 200 }, { w: 1000, h: 600 }).k).toBeLessThan(1);
    expect(fitView({ width: 0, height: 0 }, { w: 100, h: 100 })).toEqual({ k: 1, x: 0, y: 0 });
  });

  it("reveals an off-screen rectangle", () => {
    const v = revealView({ k: 1, x: 0, y: 0 }, { x: 900, y: 10, w: 100, h: 50 }, { w: 500, h: 300 });
    expect(v.x).toBeLessThan(0);
    const same = revealView({ k: 1, x: 0, y: 0 }, { x: 50, y: 50, w: 100, h: 50 }, { w: 500, h: 300 });
    expect(same).toEqual({ k: 1, x: 0, y: 0 });
  });

  it("uses the available width for tall graphs with only a small outer padding", () => {
    const view = fitView({ width: 1400, height: 3200 }, { w: 1000, h: 600 });
    expect(view.k).toBeCloseTo(984 / 1400);
    expect(view.x).toBeCloseTo(8);
    expect(view.x + 1400 * view.k).toBeCloseTo(992);
    expect(view.y).toBe(8);
  });

  it("builds a rounded path", () => {
    expect(pathOf([])).toBe("");
    expect(
      pathOf([
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ]),
    ).toBe("M0 0 L10 0");
    expect(
      pathOf(
        [
          { x: 0, y: 0 },
          { x: 20, y: 0 },
          { x: 20, y: 20 },
        ],
        8,
      ),
    ).toContain("Q20 0");
  });

  it("draws graph arrows with square corners by default", () => {
    expect(
      pathOf([
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 20 },
      ]),
    ).toBe("M0 0 L20 0 L20 20");
  });
});
