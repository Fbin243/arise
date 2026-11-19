import { type EdgeLabel, Graph, type GraphLabel, layout, type NodeLabel } from "@dagrejs/dagre";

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
  back: boolean;
}

export interface DagLayout {
  nodes: DagNode[];
  edges: DagEdge[];
  width: number;
  height: number;
}

export const NODE_W = 196;
export const NODE_H = 72;
const GAP_X = 80;
const GAP_Y = 32;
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

function place(nodes: DagNodeInput[], edges: DagEdgeInput[], layers: Map<string, number>): Graph<GraphLabel, NodeLabel, EdgeLabel> {
  const g = new Graph<GraphLabel, NodeLabel, EdgeLabel>();
  g.setGraph({ rankdir: "LR", nodesep: GAP_Y, ranksep: GAP_X, marginx: PAD, marginy: PAD });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes) g.setNode(n.id, { width: NODE_W, height: NODE_H });
  for (const e of edges) {
    const forward = (layers.get(e.to) ?? 0) > (layers.get(e.from) ?? 0);
    if (e.kind === "needs" && forward) g.setEdge(e.from, e.to);
  }
  layout(g);
  return g;
}

export function layoutDag(inputNodes: DagNodeInput[], inputEdges: DagEdgeInput[]): DagLayout {
  if (inputNodes.length === 0) return { nodes: [], edges: [], width: 0, height: 0 };
  const known = new Set(inputNodes.map((n) => n.id));
  const edges = inputEdges.filter((e) => known.has(e.from) && known.has(e.to));
  const layers = layerOf(inputNodes, edges);
  const g = place(inputNodes, edges, layers);
  const nodes: DagNode[] = inputNodes.map((n) => {
    const at = g.node(n.id);
    return { ...n, layer: layers.get(n.id) ?? 0, x: (at.x ?? 0) - NODE_W / 2, y: (at.y ?? 0) - NODE_H / 2 };
  });
  const laid: DagEdge[] = edges.map((e) => ({ ...e, back: (layers.get(e.to) ?? 0) <= (layers.get(e.from) ?? 0) }));
  const box = g.graph();
  return { nodes, edges: laid, width: box.width ?? 0, height: box.height ?? 0 };
}

const WIDE = 1100;
const REACH = 2;

export function isWide(layout: DagLayout): boolean {
  return layout.width > WIDE;
}

export function fitTargets(layout: DagLayout, focus: string | null): { id: string }[] | undefined {
  if (!isWide(layout)) return undefined;
  const center = layout.nodes.find((n) => n.id === focus)?.layer ?? REACH;
  return layout.nodes.filter((n) => Math.abs(n.layer - center) <= REACH).map((n) => ({ id: n.id }));
}
