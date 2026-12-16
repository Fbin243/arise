import type { DagNode, Point } from "./dag";
import type { RouteSpace } from "./dag-routing";

function intersects(a: Point, b: Point, c: Point, d: Point): boolean {
  if (a.x === b.x && c.x === d.x)
    return a.x === c.x && Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) < Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y));
  if (a.y === b.y && c.y === d.y)
    return a.y === c.y && Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) < Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x));
  return false;
}

function crossing(a: Point, b: Point, c: Point, d: Point): boolean {
  if (a.x === b.x && c.y === d.y)
    return a.x >= Math.min(c.x, d.x) && a.x <= Math.max(c.x, d.x) && c.y >= Math.min(a.y, b.y) && c.y <= Math.max(a.y, b.y);
  if (a.y === b.y && c.x === d.x)
    return c.x >= Math.min(a.x, b.x) && c.x <= Math.max(a.x, b.x) && a.y >= Math.min(c.y, d.y) && a.y <= Math.max(c.y, d.y);
  return false;
}

function hits(a: Point, b: Point, node: DagNode, size: RouteSpace["size"]): boolean {
  const right = node.x + size.width;
  const bottom = node.y + size.height;
  if (a.x === b.x) return a.x >= node.x && a.x <= right && Math.max(a.y, b.y) > node.y && Math.min(a.y, b.y) < bottom;
  return a.y >= node.y && a.y <= bottom && Math.max(a.x, b.x) > node.x && Math.min(a.x, b.x) < right;
}

function crowding(a: Point, b: Point, segment: RouteSpace["segments"][number], clearance: number): number {
  const { a: c, b: d } = segment;
  const vertical = a.x === b.x;
  if (vertical !== (c.x === d.x)) return 0;
  const distance = Math.abs(vertical ? a.x - c.x : a.y - c.y);
  const axis = vertical ? "y" : "x";
  const start = Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis]));
  const end = Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]));
  return Math.max(0, end - start) * Math.max(0, clearance - distance) * 4;
}

export function travelCost(a: Point, b: Point, space: RouteSpace): number {
  if (space.nodes.some((node) => hits(a, b, node, space.size))) return Number.POSITIVE_INFINITY;
  if (space.segments.some(({ a: c, b: d }) => intersects(a, b, c, d))) return Number.POSITIVE_INFINITY;
  const crossings = space.segments.filter(({ a: c, b: d }) => crossing(a, b, c, d)).length;
  if (crossings > 0 && !space.allowCrossings) return Number.POSITIVE_INFINITY;
  const crowded = crowdingCost(a, b, space);
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + crossings * 10000 + crowded;
}

export function crowdingCost(a: Point, b: Point, space: RouteSpace, clearance = 16): number {
  return space.segments.reduce((cost, segment) => cost + crowding(a, b, segment, clearance), 0);
}

function coordinates(values: number[]): number[] {
  return [...new Set(values.map((value) => Math.max(4, value)))].sort((a, b) => a - b);
}

export function routeGrid(starts: Point[], ends: Point[], source: RouteSpace) {
  const terminals = [...starts, ...ends];
  const low = Math.min(...terminals.map((p) => p.y)) - 24;
  const high = Math.max(...terminals.map((p) => p.y)) + 24;
  const nodes = source.nodes.filter((node) => node.y <= high && node.y + source.size.height >= low);
  const segments = source.segments.filter(({ a, b }) => Math.min(a.y, b.y) <= high && Math.max(a.y, b.y) >= low);
  const xs = coordinates([
    8,
    ...terminals.map((p) => p.x),
    ...nodes.flatMap((n) => [n.x - 12, n.x + source.size.width + 12]),
    ...segments.flatMap(({ a, b }) => [a.x - 16, b.x + 16]),
  ]);
  const ys = coordinates([
    Math.max(4, low),
    high,
    ...terminals.map((p) => p.y),
    ...nodes.flatMap((n) => [n.y - 12, n.y + source.size.height + 12]),
    ...segments.flatMap(({ a, b }) => [Math.max(4, a.y - 16), b.y + 16]).filter((y) => y >= low && y <= high),
  ]);
  const points = ys.flatMap((y) => xs.map((x) => ({ x, y })));
  const bottom = ys.at(-1) ?? high;
  const top = ys[0] ?? low;
  const space = {
    ...source,
    nodes: source.nodes.filter((node) => node.y <= bottom && node.y + source.size.height >= top),
    segments: source.segments.filter(({ a, b }) => Math.min(a.y, b.y) <= bottom && Math.max(a.y, b.y) >= top),
  };
  const index = (p: Point) => ys.indexOf(p.y) * xs.length + xs.indexOf(p.x);
  const neighbors = (id: number) => {
    const result = [id - xs.length, id + xs.length].filter((n) => n >= 0 && n < points.length);
    if (id % xs.length > 0) result.push(id - 1);
    if (id % xs.length < xs.length - 1) result.push(id + 1);
    return result;
  };
  return { points, index, neighbors, space };
}
