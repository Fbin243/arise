import { expect, it } from "bun:test";
import type { Point } from "./dag";
import { straightenPath } from "./dag-straighten";
import type { RouteSpace } from "./dag-routing";

const wave: Point[] = [
  { x: 20, y: 20 },
  { x: 60, y: 20 },
  { x: 60, y: 28 },
  { x: 140, y: 28 },
  { x: 140, y: 20 },
  { x: 200, y: 20 },
];
const empty: RouteSpace = { nodes: [], segments: [], size: { width: 40, height: 40 } };

it("removes an unnecessary shallow wave without moving arrow endpoints", () => {
  expect(straightenPath(wave, empty)).toEqual([
    { x: 20, y: 20 },
    { x: 200, y: 20 },
  ]);
});

it("retains the detour when a straight shortcut would cross a node", () => {
  const nodes = [{ id: "a", kind: "agent", stage: "work", bot: null, waits: [], x: 80, y: 0, layer: 0 }];
  const path = wave.map((point) => ({ ...point, y: point.y === 28 ? 52 : point.y }));
  const result = straightenPath(path, { ...empty, nodes });
  expect(result.length).toBeGreaterThanOrEqual(4);
  expect(result.some((point) => point.y === 52)).toBe(true);
  expect(result[0]).toEqual(path[0]);
  expect(result.at(-1)).toEqual(path.at(-1));
});

it("does not straighten onto an existing wire", () => {
  const segments = [{ a: { x: 80, y: 20 }, b: { x: 120, y: 20 } }];
  const result = straightenPath(wave, { ...empty, segments });
  expect(result.length).toBeGreaterThanOrEqual(4);
  expect(result.some((point) => point.y === 28)).toBe(true);
  expect(result[0]).toEqual(wave[0]);
  expect(result.at(-1)).toEqual(wave.at(-1));
});

it("can remove a wave around a point crossing without sharing a segment", () => {
  const segments = [{ a: { x: 100, y: 0 }, b: { x: 100, y: 24 } }];
  expect(straightenPath(wave, { ...empty, segments })).toEqual([
    { x: 20, y: 20 },
    { x: 200, y: 20 },
  ]);
});

it("removes a two-pixel spacing jog when the straight wire already has fourteen pixels of clearance", () => {
  const path = wave.map((point) => ({ ...point, y: point.y === 28 ? 22 : point.y }));
  const segments = [{ a: { x: 20, y: 6 }, b: { x: 200, y: 6 } }];
  expect(straightenPath(path, { ...empty, segments })).toEqual([
    { x: 20, y: 20 },
    { x: 200, y: 20 },
  ]);
});

it("does not flatten a wave when that would tightly crowd a parallel wire", () => {
  const segments = [{ a: { x: 20, y: 12 }, b: { x: 200, y: 12 } }];
  const result = straightenPath(wave, { ...empty, segments });
  expect(result.length).toBeGreaterThanOrEqual(4);
  expect(result.some((point) => point.y === 28)).toBe(true);
});
