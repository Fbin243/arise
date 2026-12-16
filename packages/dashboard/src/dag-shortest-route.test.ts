import { expect, it } from "bun:test";
import { NODE_H, NODE_W, type DagNode } from "./dag";
import { routeEdges } from "./dag-routing";

const node = (id: string, x: number, y: number): DagNode => ({ id, x, y, layer: 0, kind: "agent", stage: "work", bot: null, waits: [] });
const edge = { id: "edge", from: "a", to: "b", kind: "needs" as const, back: false, points: [] };
const size = { width: NODE_W, height: NODE_H };

it("uses the nearest of all four sides for unobstructed neighbors", () => {
  const a = node("a", 400, 300);
  const cases = [
    { b: node("b", 668, 300), start: { x: 596, y: 336 }, end: { x: 668, y: 336 } },
    { b: node("b", 132, 300), start: { x: 400, y: 336 }, end: { x: 328, y: 336 } },
    { b: node("b", 400, 468), start: { x: 498, y: 372 }, end: { x: 498, y: 468 } },
    { b: node("b", 400, 132), start: { x: 498, y: 300 }, end: { x: 498, y: 204 } },
  ];
  for (const { b, start, end } of cases) expect(routeEdges([edge], [a, b], size)[0]?.points).toEqual([start, end]);
});

it("takes the shortest available detour around an intervening node", () => {
  const out = routeEdges([edge], [node("a", 32, 100), node("b", 568, 100), node("obstacle", 300, 100)], size);
  const points = out[0]?.points ?? [];
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a !== undefined && b !== undefined) length += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  }
  expect(length).toBe(436);
  expect(points).toHaveLength(6);
});

it("assigns different ports and lanes to duplicate semantic edges", () => {
  const out = routeEdges([edge, { ...edge, id: "second", kind: "fail" }], [node("a", 32, 100), node("b", 300, 100)], size);
  expect(out[0]?.points).not.toEqual(out[1]?.points);
  expect(out.every((entry) => entry.points.length >= 2)).toBe(true);
});
