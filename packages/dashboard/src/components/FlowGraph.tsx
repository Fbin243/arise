import "@xyflow/react/dist/style.css";
import {
  Background,
  BackgroundVariant,
  Controls,
  type Edge,
  Handle,
  MarkerType,
  MiniMap,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
} from "@xyflow/react";
import { type ReactNode, useMemo } from "react";
import { type DagEdge, type DagLayout, type DagNode, fitTargets, isWide, NODE_H, NODE_W } from "../dag";

type StepNode = Node<{ content: ReactNode }, "step">;

const edgeColor: Record<DagEdge["kind"], string> = {
  needs: "var(--color-accent)",
  fail: "var(--color-bad)",
  changes: "var(--color-warn)",
  timeout: "var(--color-warn)",
};

const edgeDash: Record<DagEdge["kind"], string | undefined> = {
  needs: undefined,
  fail: "6 4",
  changes: "6 4",
  timeout: "2 4",
};

function StepCard({ data }: NodeProps<StepNode>) {
  return (
    <>
      <Handle type="target" position={Position.Left} id="in" isConnectable={false} />
      <Handle type="source" position={Position.Right} id="out" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} id="loop-out" isConnectable={false} />
      <Handle type="target" position={Position.Bottom} id="loop-in" isConnectable={false} />
      {data.content}
    </>
  );
}

const nodeTypes = { step: StepCard };

function toEdge(e: DagEdge): Edge {
  const color = edgeColor[e.kind];
  return {
    id: `${e.from}-${e.to}-${e.kind}`,
    source: e.from,
    target: e.to,
    sourceHandle: e.back ? "loop-out" : "out",
    targetHandle: e.back ? "loop-in" : "in",
    type: "smoothstep",
    selectable: false,
    focusable: false,
    style: { stroke: color, strokeWidth: 1.5, strokeDasharray: edgeDash[e.kind] },
    markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
  };
}

interface Props {
  layout: DagLayout;
  label: string;
  render: (node: DagNode) => ReactNode;
  focus?: string | null;
}

export function FlowGraph({ layout, label, render, focus = null }: Props) {
  const nodes = useMemo<StepNode[]>(
    () =>
      layout.nodes.map((n) => ({
        id: n.id,
        type: "step",
        position: { x: n.x, y: n.y },
        width: NODE_W,
        height: NODE_H,
        draggable: false,
        connectable: false,
        selectable: false,
        focusable: false,
        data: { content: render(n) },
      })),
    [layout, render],
  );
  const edges = useMemo(() => layout.edges.map(toEdge), [layout]);
  const targets = useMemo(() => fitTargets(layout, focus), [layout, focus]);
  const height = Math.min(Math.max(layout.height + 48, 300), 640);
  return (
    <section aria-label={label} className="arise-flow border border-line bg-bg" style={{ height }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.15, maxZoom: 1, nodes: targets }}
        minZoom={0.2}
        maxZoom={2.5}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        zoomOnScroll={false}
        zoomOnPinch
        zoomOnDoubleClick
        preventScrolling={false}
        panOnDrag
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
        <Controls showInteractive={false} position="top-right" />
        {isWide(layout) && (
          <MiniMap pannable zoomable position="bottom-right" style={{ width: 160, height: 96 }} ariaLabel={`${label} minimap`} />
        )}
      </ReactFlow>
    </section>
  );
}
