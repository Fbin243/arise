import { expect, it } from "bun:test";
import { searchRoute } from "./dag-route-search";
import type { Point } from "./dag";

function turns(points: Point[]): number {
  return points.reduce((count, point, index) => {
    const before = points[index - 1];
    const after = points[index + 1];
    if (before === undefined || after === undefined) return count;
    return count + Number((point.x === before.x) !== (after.x === point.x));
  }, 0);
}

it("prefers a clean detour over weaving between nearby parallel wires", () => {
  const path = searchRoute([{ x: 20, y: 20 }], [{ x: 240, y: 20 }], {
    nodes: [],
    size: { width: 196, height: 72 },
    segments: [
      { a: { x: 80, y: 28 }, b: { x: 120, y: 28 } },
      { a: { x: 160, y: 12 }, b: { x: 200, y: 12 } },
    ],
  });
  expect(path[0]).toEqual({ x: 20, y: 20 });
  expect(path.at(-1)).toEqual({ x: 240, y: 20 });
  expect(turns(path)).toBeLessThanOrEqual(2);
});
