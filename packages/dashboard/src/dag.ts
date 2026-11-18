export interface DagNodeInput {
  id: string;
  kind: string;
  stage: string;
  bot: string | null;
  waits: string[];
}

export interface DagEdgeInput {
  from: string;
  to: string;
  kind: "needs" | "fail" | "changes" | "timeout";
}

export interface DagNode extends DagNodeInput {
  x: number;
  y: number;
  layer: number;
}

export interface DagEdge extends DagEdgeInput {
  path: string;
  back: boolean;
}

export interface DagLayout {
  nodes: DagNode[];
  edges: DagEdge[];
  width: number;
  height: number;
}

export const NODE_W = 176;
export const NODE_H = 68;
const GAP_X = 72;
const GAP_Y = 28;
const PAD = 24;

function layerOf(nodes: DagNodeInput[], edges: DagEdgeInput[]): Map<string, number> {
  const layers = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  const needs = edges.filter((e) => e.kind === "needs");
  for (let pass = 0; pass < nodes.length; pass++) {
    let changed = false;
    for (const e of needs) {
      const next = (layers.get(e.from) ?? 0) + 1;
      if (next > (layers.get(e.to) ?? 0) && next <= nodes.length) {
        layers.set(e.to, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return layers;
}

function forwardPath(from: DagNode, to: DagNode): string {
  const x1 = from.x + NODE_W;
  const y1 = from.y + NODE_H / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_H / 2;
  const dx = Math.max(24, (x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function backPath(from: DagNode, to: DagNode, depth: number): string {
  if (from.id === to.id) {
    const sx = from.x + NODE_W / 2;
    const sy = from.y + NODE_H;
    const drop = 26 + depth * 10;
    return `M ${sx - 14} ${sy} C ${sx - 40} ${sy + drop}, ${sx + 40} ${sy + drop}, ${sx + 14} ${sy}`;
  }
  const x1 = from.x + NODE_W / 2;
  const y1 = from.y + NODE_H;
  const x2 = to.x + NODE_W / 2;
  const y2 = to.y + NODE_H;
  const drop = 28 + depth * 10;
  return `M ${x1} ${y1} C ${x1} ${y1 + drop}, ${x2} ${y2 + drop}, ${x2} ${y2}`;
}

export function layoutDag(inputNodes: DagNodeInput[], inputEdges: DagEdgeInput[]): DagLayout {
  const known = new Set(inputNodes.map((n) => n.id));
  const edges = inputEdges.filter((e) => known.has(e.from) && known.has(e.to));
  const layers = layerOf(inputNodes, edges);
  const columns = new Map<number, DagNodeInput[]>();
  for (const n of inputNodes) {
    const layer = layers.get(n.id) ?? 0;
    columns.set(layer, [...(columns.get(layer) ?? []), n]);
  }
  const tallest = Math.max(1, ...[...columns.values()].map((c) => c.length));
  const innerHeight = tallest * NODE_H + (tallest - 1) * GAP_Y;
  const nodes: DagNode[] = [];
  for (const [layer, column] of columns) {
    const colHeight = column.length * NODE_H + (column.length - 1) * GAP_Y;
    const offset = (innerHeight - colHeight) / 2;
    column.forEach((n, row) => {
      nodes.push({ ...n, layer, x: PAD + layer * (NODE_W + GAP_X), y: PAD + offset + row * (NODE_H + GAP_Y) });
    });
  }
  nodes.sort((a, b) => inputNodes.findIndex((n) => n.id === a.id) - inputNodes.findIndex((n) => n.id === b.id));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  let backCount = 0;
  const laid: DagEdge[] = [];
  for (const e of edges) {
    const from = byId.get(e.from);
    const to = byId.get(e.to);
    if (!from || !to) continue;
    const back = to.layer <= from.layer;
    if (back) backCount += 1;
    laid.push({ ...e, back, path: back ? backPath(from, to, backCount) : forwardPath(from, to) });
  }
  const maxLayer = Math.max(0, ...nodes.map((n) => n.layer));
  return {
    nodes,
    edges: laid,
    width: PAD * 2 + (maxLayer + 1) * NODE_W + maxLayer * GAP_X,
    height: PAD * 2 + innerHeight + (backCount > 0 ? 28 + backCount * 10 : 0),
  };
}
