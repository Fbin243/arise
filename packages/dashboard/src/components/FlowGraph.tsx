import "@xyflow/react/dist/style.css";
import {
  Background,
  BackgroundVariant,
  Controls,
  type Edge,
  Handle,
  MarkerType,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
} from "@xyflow/react";
import { type ReactNode, useMemo } from "react";
import { type DagEdge, type DagLayout, type DagNode, NODE_H, NODE_W } from "../dag";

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
      <Handle type="source" position={Position.Bottom} id="down" isConnectable={false} />
      <Handle type="target" position={Position.Top} id="up" isConnectable={false} />
      {data.content}
    </>
  );
}

const nodeTypes = { step: StepCard };

function handlesOf(e: DagEdge): [string, string] {
  if (e.back) return ["loop-out", "loop-in"];
  if (e.wrap) return ["down", "up"];
  return ["out", "in"];
}

function toEdge(e: DagEdge): Edge {
  const color = edgeColor[e.kind];
  const [sourceHandle, targetHandle] = handlesOf(e);
  return {
    id: `${e.from}-${e.to}-${e.kind}`,
    source: e.from,
    target: e.to,
    sourceHandle,
    targetHandle,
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
}

export function FlowGraph({ layout, label, render }: Props) {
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
  const height = Math.min(Math.max(layout.height + 32, 240), 720);
  return (
    <section aria-label={label} className="arise-flow border border-line bg-bg" style={{ height }}>
      <ReactFlow
        key={`${layout.width}x${layout.height}`}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.08, maxZoom: 1 }}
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
      </ReactFlow>
    </section>
  );
}
