import type { DagLayout, DagNode, Point } from "./dag";
import { routeFold } from "./dag-routing";

interface NodeSize {
  width: number;
  height: number;
}

interface FoldRow {
  index: number;
  left: number;
  right: number;
  originY: number;
  top: number;
  bottom: number;
}

export interface FoldPosition {
  node: DagNode;
  row: FoldRow;
  above: boolean;
  below: boolean;
}

export interface FoldGeometry {
  size: NodeSize;
  width: number;
  positions: Map<string, FoldPosition>;
}

const PAD = 32;
const MAX_WIDTH = 1100;
const ROW_GAP = 96;

function rowsOf(nodes: DagNode[], size: NodeSize): { rows: FoldRow[]; assignments: Map<string, FoldRow> } {
  const columns = new Map<number, DagNode[]>();
  for (const node of nodes) {
    const column = columns.get(node.x) ?? [];
    column.push(node);
    columns.set(node.x, column);
  }
  const rows: FoldRow[] = [];
  const assignments = new Map<string, FoldRow>();
  let row: FoldRow | undefined;
  for (const [x, column] of [...columns].sort(([a], [b]) => a - b)) {
    if (row === undefined || x + size.width - row.left > MAX_WIDTH - PAD * 2) {
      row = { index: rows.length, left: x, right: x, originY: Number.POSITIVE_INFINITY, top: 0, bottom: 0 };
      rows.push(row);
    }
    row.right = x + size.width;
    for (const node of column) {
      assignments.set(node.id, row);
      row.originY = Math.min(row.originY, node.y);
      row.bottom = Math.max(row.bottom, node.y + size.height);
    }
  }
  let top = PAD;
  for (const entry of rows) {
    const height = entry.bottom - entry.originY;
    entry.top = top;
    entry.bottom = top + height;
    top = entry.bottom + ROW_GAP;
  }
  return { rows, assignments };
}

function transform(point: Point, row: FoldRow, width: number): Point {
  let x = point.x - row.left;
  if (row.index % 2 === 1) x = width - x;
  return { x: PAD + x, y: row.top + point.y - row.originY };
}

function place(node: DagNode, row: FoldRow, geometry: FoldGeometry): DagNode {
  const point = transform(node, row, geometry.width);
  if (row.index % 2 === 1) point.x -= geometry.size.width;
  return { ...node, ...point };
}

export function foldDag(layout: DagLayout, size: NodeSize): DagLayout {
  const { rows, assignments } = rowsOf(layout.nodes, size);
  const width = Math.max(0, ...rows.map((row) => row.right - row.left));
  const geometry: FoldGeometry = { size, width, positions: new Map() };
  const columns = new Map<string, FoldPosition[]>();
  const nodes = layout.nodes.map((node) => {
    const row = assignments.get(node.id);
    if (row === undefined) return node;
    const placed = place(node, row, geometry);
    const position = { node: placed, row, above: false, below: false };
    geometry.positions.set(node.id, position);
    const key = `${row.index}:${placed.x}`;
    const column = columns.get(key) ?? [];
    column.push(position);
    columns.set(key, column);
    return placed;
  });
  for (const column of columns.values()) {
    column.sort((a, b) => a.node.y - b.node.y);
    for (const [index, position] of column.entries()) {
      position.above = index > 0;
      position.below = index < column.length - 1;
    }
  }
  const edges = layout.edges.map((edge, index) => {
    const from = geometry.positions.get(edge.from);
    const to = geometry.positions.get(edge.to);
    if (from === undefined || to === undefined) return edge;
    if (edge.kind === "needs" && !edge.back && from.row === to.row && edge.points.length > 1) {
      return { ...edge, points: edge.points.map((point) => transform(point, from.row, width)) };
    }
    return { ...edge, points: routeFold(from, to, geometry, index) };
  });
  const points = edges.flatMap((edge) => edge.points);
  return {
    nodes,
    edges,
    width: Math.max(width + PAD * 2, ...points.map((point) => point.x + PAD)),
    height: Math.max(PAD, ...rows.map((row) => row.bottom + PAD), ...points.map((point) => point.y + PAD)),
  };
}
