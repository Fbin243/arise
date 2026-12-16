import { expect, it } from "bun:test";
import { travelCost } from "./dag-route-space";
import type { RouteSpace } from "./dag-routing";

it("prefers separated parallel wires over equally short crowded wires", () => {
  const space: RouteSpace = {
    nodes: [],
    size: { width: 196, height: 72 },
    segments: [{ a: { x: 20, y: 100 }, b: { x: 120, y: 100 } }],
  };
  expect(travelCost({ x: 20, y: 108 }, { x: 120, y: 108 }, space)).toBeGreaterThan(
    travelCost({ x: 20, y: 120 }, { x: 120, y: 120 }, space),
  );
  expect(travelCost({ x: 20, y: 120 }, { x: 120, y: 120 }, space)).toBe(100);
  expect(travelCost({ x: 140, y: 108 }, { x: 240, y: 108 }, space)).toBe(100);
});

it("applies the same clearance preference to vertical wires", () => {
  const space: RouteSpace = {
    nodes: [],
    size: { width: 196, height: 72 },
    segments: [{ a: { x: 100, y: 20 }, b: { x: 100, y: 120 } }],
  };
  expect(travelCost({ x: 108, y: 20 }, { x: 108, y: 120 }, space)).toBeGreaterThan(
    travelCost({ x: 120, y: 20 }, { x: 120, y: 120 }, space),
  );
  expect(travelCost({ x: 100, y: 20 }, { x: 100, y: 120 }, space)).toBe(Number.POSITIVE_INFINITY);
});
