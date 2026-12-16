import type { DagLayout, DagNode, Point } from "./dag";
import { routeEdges } from "./dag-routing";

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

const PAD = 24;
const MAX_WIDTH = 1280;
const ROW_GAP = 112;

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

function transform(point: Point, row: FoldRow): Point {
  return { x: PAD + point.x - row.left, y: row.top + point.y - row.originY };
}

function place(node: DagNode, row: FoldRow): DagNode {
  const point = transform(node, row);
  return { ...node, ...point };
}

export function foldDag(layout: DagLayout, size: NodeSize): DagLayout {
  const { rows, assignments } = rowsOf(layout.nodes, size);
  const width = Math.max(0, ...rows.map((row) => row.right - row.left));
  const nodes = layout.nodes.map((node) => {
    const row = assignments.get(node.id);
    if (row === undefined) return node;
    return place(node, row);
  });
  const rowOf = new Map([...assignments].map(([id, row]) => [id, row.index]));
  const edges = routeEdges(layout.edges, nodes, { ...size, rows: rowOf });
  const points = edges.flatMap((edge) => edge.points);
  return {
    nodes,
    edges,
    width: Math.max(width + PAD * 2, ...points.map((point) => point.x + PAD)),
    height: Math.max(PAD, ...rows.map((row) => row.bottom + PAD), ...points.map((point) => point.y + PAD)),
  };
}
