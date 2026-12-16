import type { DagEdge, DagNode, Point } from "./dag";
import { crowdingCost, travelCost } from "./dag-route-space";
import type { RouteSpace } from "./dag-routing";

function segments(points: Point[]) {
  return points.slice(1).flatMap((b, index) => {
    const a = points[index];
    return a === undefined ? [] : [{ a, b }];
  });
}

function compact(points: Point[]): Point[] {
  const distinct = points.filter((point, index) => point.x !== points[index - 1]?.x || point.y !== points[index - 1]?.y);
  return distinct.filter((point, index) => {
    const before = distinct[index - 1];
    const after = distinct[index + 1];
    if (before === undefined || after === undefined) return true;
    return !(before.x === point.x && after.x === point.x) && !(before.y === point.y && after.y === point.y);
  });
}

function valid(points: Point[], original: Point[], space: RouteSpace): boolean {
  const lines = segments(points);
  if (lines.some(({ a, b }) => !Number.isFinite(travelCost(a, b, space)))) return false;
  const penalty = (path: Point[]) => segments(path).reduce((cost, { a, b }) => cost + crowdingCost(a, b, space, 14), 0);
  return penalty(points) <= penalty(original);
}

export function straightenPath(input: Point[], space: RouteSpace): Point[] {
  let points = compact(input);
  for (let end = points.length - 1; end >= 2; end--) {
    for (let start = 0; start < end - 1; start++) {
      const a = points[start];
      const b = points[end];
      if (a === undefined || b === undefined) continue;
      const original = points.slice(start, end + 1);
      const outside = [...space.segments, ...segments(points.slice(0, start + 1)), ...segments(points.slice(end))];
      const local = { ...space, segments: outside, allowCrossings: true };
      const candidates = [compact([a, { x: a.x, y: b.y }, b]), compact([a, { x: b.x, y: a.y }, b])];
      const replacement = candidates.find((path) => path.length < original.length && valid(path, original, local));
      if (replacement === undefined) continue;
      points = compact([...points.slice(0, start), ...replacement, ...points.slice(end + 1)]);
      end = points.length;
      break;
    }
  }
  return points;
}

export function straightenEdges(edges: DagEdge[], nodes: DagNode[], size: RouteSpace["size"]): DagEdge[] {
  const result = [...edges];
  for (const [index, edge] of result.entries()) {
    if (edge.points.length < 4) continue;
    const xs = edge.points.map((point) => point.x);
    const ys = edge.points.map((point) => point.y);
    const left = Math.min(...xs) - 16;
    const right = Math.max(...xs) + 16;
    const top = Math.min(...ys) - 16;
    const bottom = Math.max(...ys) + 16;
    const nearby = result
      .flatMap((other, i) => (i === index ? [] : segments(other.points)))
      .filter(
        ({ a, b }) =>
          Math.min(a.x, b.x) <= right && Math.max(a.x, b.x) >= left && Math.min(a.y, b.y) <= bottom && Math.max(a.y, b.y) >= top,
      );
    const obstacles = nodes.filter(
      (node) => node.x <= right && node.x + size.width >= left && node.y <= bottom && node.y + size.height >= top,
    );
    const points = straightenPath(edge.points, { nodes: obstacles, segments: nearby, size });
    result[index] = { ...edge, points };
  }
  return result;
}
