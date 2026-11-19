import type { ELK, ElkNode } from "elkjs/lib/elk.bundled.js";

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
  wrap: boolean;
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
const PAD = 24;
const MAX_W = 1100;
const MIN_ASPECT = 1.4;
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

function graphOf(nodes: DagNodeInput[], edges: DagEdgeInput[], layers: Map<string, number>, aspect: number | null): ElkNode {
  const forward = edges.filter((e) => e.kind === "needs" && (layers.get(e.to) ?? 0) > (layers.get(e.from) ?? 0));
  return {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      ...wrapping(aspect),
      "elk.spacing.nodeNode": String(GAP_Y),
      "elk.layered.spacing.nodeNodeBetweenLayers": String(GAP_X),
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.padding": `[top=${PAD},left=${PAD},bottom=${PAD},right=${PAD}]`,
    },
    children: nodes.map((n) => ({ id: n.id, width: NODE_W, height: NODE_H })),
    edges: forward.map((e, i) => ({ id: `e${i}`, sources: [e.from], targets: [e.to] })),
  };
}

export async function layoutDag(inputNodes: DagNodeInput[], inputEdges: DagEdgeInput[]): Promise<DagLayout> {
  if (inputNodes.length === 0) return EMPTY_LAYOUT;
  const known = new Set(inputNodes.map((n) => n.id));
  const edges = inputEdges.filter((e) => known.has(e.from) && known.has(e.to));
  const layers = layerOf(inputNodes, edges);
  const flat = await run(graphOf(inputNodes, edges, layers, null));
  const out = await rewrap(flat, () => graphOf(inputNodes, edges, layers, aspectFor(flat)));
  const at = new Map((out.children ?? []).map((c) => [c.id, c]));
  const nodes: DagNode[] = inputNodes.map((n) => {
    const box = at.get(n.id);
    return { ...n, layer: layers.get(n.id) ?? 0, x: box?.x ?? 0, y: box?.y ?? 0 };
  });
  const placed = new Map(nodes.map((n) => [n.id, n]));
  const laid: DagEdge[] = edges.map((e) => routeOf(e, placed.get(e.from), placed.get(e.to)));
  return { nodes, edges: laid, width: out.width ?? 0, height: out.height ?? 0 };
}

function routeOf(e: DagEdgeInput, from: DagNode | undefined, to: DagNode | undefined): DagEdge {
  const back = from === undefined || to === undefined || to.layer <= from.layer;
  const wrap = !back && to.x <= from.x;
  return { ...e, back, wrap };
}

function aspectFor(flat: ElkNode): number {
  const rows = Math.ceil((flat.width ?? 0) / MAX_W);
  const height = rows * ((flat.height ?? NODE_H) - 2 * PAD + GAP_Y);
  return Math.min(Math.max(MAX_W / height, MIN_ASPECT), MAX_ASPECT);
}

async function rewrap(flat: ElkNode, wrapped: () => ElkNode): Promise<ElkNode> {
  if ((flat.width ?? 0) <= MAX_W) return flat;
  return run(wrapped());
}

export function layoutKey(nodes: DagNodeInput[], edges: DagEdgeInput[]): string {
  return JSON.stringify([nodes, edges]);
}
