import type { ELK, ElkExtendedEdge, ElkNode } from "elkjs/lib/elk.bundled.js";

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

export interface Point {
  x: number;
  y: number;
}

export interface DagEdge extends DagEdgeInput {
  id: string;
  back: boolean;
  points: Point[];
}

export interface DagLayout {
  nodes: DagNode[];
  edges: DagEdge[];
  width: number;
  height: number;
}

export const NODE_W = 196;
export const NODE_H = 72;
const GAP_X = 72;
const GAP_Y = 40;
const EDGE_GAP = 12;
const PAD = 24;
const MAX_W = 1100;
const MIN_ASPECT = 0.6;
const MAX_ASPECT = 4;

export const EMPTY_LAYOUT: DagLayout = { nodes: [], edges: [], width: 0, height: 0 };

let engine: Promise<ELK> | null = null;

function elk(): Promise<ELK> {
  if (engine === null) engine = import("elkjs/lib/elk.bundled.js").then((m) => new m.default());
  return engine;
}

async function run(graph: ElkNode): Promise<ElkNode> {
  return (await elk()).layout(graph);
}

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

function wrapping(aspect: number | null): Record<string, string> {
  if (aspect === null) return { "elk.layered.wrapping.strategy": "OFF" };
  return {
    "elk.layered.wrapping.strategy": "MULTI_EDGE",
    "elk.aspectRatio": aspect.toFixed(3),
    "elk.layered.wrapping.additionalEdgeSpacing": String(GAP_Y),
  };
}

const edgeId = (e: DagEdgeInput, i: number): string => `${e.from}>${e.to}:${e.kind}:${i}`;

function graphOf(nodes: DagNodeInput[], edges: DagEdgeInput[], layers: Map<string, number>, aspect: number | null): ElkNode {
  const ordered = nodes
    .map((n, i) => ({ n, i }))
    .sort((a, b) => (layers.get(a.n.id) ?? 0) - (layers.get(b.n.id) ?? 0) || a.i - b.i)
    .map((x) => x.n);
  return {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      ...wrapping(aspect),
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
      "elk.layered.mergeEdges": "false",
      "elk.spacing.nodeNode": String(GAP_Y),
      "elk.layered.spacing.nodeNodeBetweenLayers": String(GAP_X),
      "elk.spacing.edgeEdge": String(EDGE_GAP),
      "elk.spacing.edgeNode": String(EDGE_GAP + 4),
      "elk.layered.spacing.edgeEdgeBetweenLayers": String(EDGE_GAP),
      "elk.layered.spacing.edgeNodeBetweenLayers": String(EDGE_GAP + 4),
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.padding": `[top=${PAD},left=${PAD},bottom=${PAD},right=${PAD}]`,
    },
    children: ordered.map((n) => ({ id: n.id, width: NODE_W, height: NODE_H })),
    edges: edges.map((e, i) => ({ id: edgeId(e, i), sources: [e.from], targets: [e.to] })),
  };
}

function pointsOf(edge: ElkExtendedEdge | undefined): Point[] {
  const points: Point[] = [];
  for (const s of edge?.sections ?? []) {
    points.push({ x: s.startPoint.x, y: s.startPoint.y });
    for (const b of s.bendPoints ?? []) points.push({ x: b.x, y: b.y });
    points.push({ x: s.endPoint.x, y: s.endPoint.y });
  }
  return points;
}

function aspectFor(flat: ElkNode): number {
  const rows = Math.ceil((flat.width ?? 0) / MAX_W);
  const height = rows * ((flat.height ?? NODE_H) - 2 * PAD + GAP_Y);
  return Math.min(Math.max(MAX_W / height, MIN_ASPECT), MAX_ASPECT);
}

async function narrow(flat: ElkNode, again: (aspect: number | null) => Promise<ElkNode>): Promise<ElkNode> {
  if ((flat.width ?? 0) <= MAX_W) return flat;
  let aspect = aspectFor(flat);
  let out = await again(aspect);
  for (let i = 0; i < 4 && (out.width ?? 0) > MAX_W * 1.25 && aspect > MIN_ASPECT; i++) {
    aspect = Math.max(aspect * 0.75, MIN_ASPECT);
    out = await again(aspect);
  }
  return out;
}

export async function layoutDag(inputNodes: DagNodeInput[], inputEdges: DagEdgeInput[]): Promise<DagLayout> {
  if (inputNodes.length === 0) return EMPTY_LAYOUT;
  const known = new Set(inputNodes.map((n) => n.id));
  const edges = inputEdges.filter((e) => known.has(e.from) && known.has(e.to));
  const layers = layerOf(inputNodes, edges);
  const flat = await run(graphOf(inputNodes, edges, layers, null));
  const out = await narrow(flat, (aspect) => run(graphOf(inputNodes, edges, layers, aspect)));
  const at = new Map((out.children ?? []).map((c) => [c.id, c]));
  const nodes: DagNode[] = inputNodes.map((n) => {
    const box = at.get(n.id);
    return { ...n, layer: layers.get(n.id) ?? 0, x: box?.x ?? 0, y: box?.y ?? 0 };
  });
  const routed = new Map((out.edges ?? []).map((e) => [e.id, e]));
  const laid: DagEdge[] = edges.map((e, i) => {
    const id = edgeId(e, i);
    const back = (layers.get(e.to) ?? 0) <= (layers.get(e.from) ?? 0);
    return { ...e, id, back, points: pointsOf(routed.get(id)) };
  });
  return { nodes, edges: laid, width: out.width ?? 0, height: out.height ?? 0 };
}

export function layoutKey(nodes: DagNodeInput[], edges: DagEdgeInput[]): string {
  return JSON.stringify([nodes, edges]);
}
