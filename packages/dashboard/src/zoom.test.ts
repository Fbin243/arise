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
    const v = fitView(500, 200, 1000, 600);
    expect(v.k).toBe(1);
    expect(v.x).toBe(250);
    expect(fitView(2000, 200, 1000, 600).k).toBeLessThan(1);
    expect(fitView(0, 0, 100, 100)).toEqual({ k: 1, x: 0, y: 0 });
  });

  it("reveals an off-screen rectangle", () => {
    const v = revealView({ k: 1, x: 0, y: 0 }, { x: 900, y: 10, w: 100, h: 50 }, 500, 300);
    expect(v.x).toBeLessThan(0);
    const same = revealView({ k: 1, x: 0, y: 0 }, { x: 50, y: 50, w: 100, h: 50 }, 500, 300);
    expect(same).toEqual({ k: 1, x: 0, y: 0 });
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
      pathOf([
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 20 },
      ]),
    ).toContain("Q20 0");
  });
});
