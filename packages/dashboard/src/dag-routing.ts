import type { DagEdge, DagNode, Point } from "./dag";
import { searchRoute } from "./dag-route-search";
import { straightenEdges } from "./dag-straighten";

interface RouteSegment {
  a: Point;
  b: Point;
}

export interface RouteSpace {
  nodes: DagNode[];
  size: { width: number; height: number; rows?: Map<string, number> };
  segments: RouteSegment[];
  allowCrossings?: boolean;
}

function ports(node: DagNode, space: RouteSpace, offset: number): Point[] {
  const { width, height } = space.size;
  return [
    { x: node.x + width / 2 + offset, y: node.y },
    { x: node.x + width, y: node.y + height / 2 + offset },
    { x: node.x + width / 2 + offset, y: node.y + height },
    { x: node.x, y: node.y + height / 2 + offset },
  ];
}

function compact(points: Point[]): Point[] {
  return points.filter((point, index) => {
    const before = points[index - 1];
    const after = points[index + 1];
    if (before === undefined || after === undefined) return true;
    return !(before.x === point.x && after.x === point.x) && !(before.y === point.y && after.y === point.y);
  });
}

export function routeEdges(edges: DagEdge[], nodes: DagNode[], size: RouteSpace["size"]): DagEdge[] {
  const space: RouteSpace = { nodes, size, segments: [] };
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const counts = new Map<string, number>();
  const used = new Set<string>();
  for (const edge of edges) {
    for (const id of [edge.from, edge.to]) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const endpoint = (id: string, shift: number, blocked: Point[] = []): Point[] => {
    const node = byId.get(id);
    if (node === undefined) return [];
    const result: Point[] = [];
    for (let side = 0; side < 4; side++) {
      for (let index = shift; index <= (counts.get(id) ?? 1) + shift; index++) {
        const gap = Math.min(14, (2 * (size.width + size.height) - 96) / ((counts.get(id) ?? 1) + 8));
        const offset = Math.ceil(index / 2) * (index % 2 === 0 ? -1 : 1) * gap;
        const span = side % 2 === 0 ? size.width : size.height;
        if (Math.abs(offset) > span / 2 - 12) continue;
        const point = ports(node, space, offset)[side];
        if (point === undefined || used.has(`${point.x}:${point.y}`)) continue;
        if (blocked.some((entry) => entry.x === point.x && entry.y === point.y)) continue;
        result.push(point);
        break;
      }
    }
    return result;
  };
  const ordered = [...edges].sort((a, b) => Number(b.kind === "needs") - Number(a.kind === "needs"));
  const routed = new Map(
    ordered.map((edge) => {
      let starts = endpoint(edge.from, 0);
      let ends = endpoint(edge.to, 0, edge.from === edge.to ? starts : []);
      const from = byId.get(edge.from);
      const to = byId.get(edge.to);
      const row = size.rows?.get(edge.from);
      if (edge.kind === "needs" && !edge.back && row !== undefined && size.rows?.get(edge.to) === row + 1) {
        starts = starts.filter((point) => point.y === (from?.y ?? 0) + size.height);
        ends = ends.filter((point) => point.y === to?.y);
      }
      let path = searchRoute(starts, ends, space);
      if (path.length === 0) path = searchRoute(starts, ends, { ...space, allowCrossings: true });
      const points = compact(path);
      for (const point of [points[0], points.at(-1)]) {
        if (point !== undefined) used.add(`${point.x}:${point.y}`);
      }
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        if (a !== undefined && b !== undefined) space.segments.push({ a, b });
      }
      return [edge.id, { ...edge, points }] as const;
    }),
  );
  return straightenEdges(
    edges.map((edge) => routed.get(edge.id) ?? edge),
    nodes,
    size,
  );
}
