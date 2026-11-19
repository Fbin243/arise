import { useMemo } from "react";
import { layoutDag, NODE_H, NODE_W, type DagEdge } from "../dag";
import { Zoomable } from "./Zoomable";
import type { PipelineTest } from "../apiTypes";

const edgeStyle: Record<DagEdge["kind"], { stroke: string; dash: string | undefined; marker: string }> = {
  needs: { stroke: "var(--color-accent)", dash: undefined, marker: "url(#arrow-needs)" },
  fail: { stroke: "var(--color-bad)", dash: "4 4", marker: "url(#arrow-fail)" },
  changes: { stroke: "var(--color-warn)", dash: "4 4", marker: "url(#arrow-changes)" },
  timeout: { stroke: "var(--color-warn)", dash: "2 3", marker: "url(#arrow-changes)" },
};

const markers: { id: string; color: string }[] = [
  { id: "arrow-needs", color: "var(--color-accent)" },
  { id: "arrow-fail", color: "var(--color-bad)" },
  { id: "arrow-changes", color: "var(--color-warn)" },
];

const legend: { label: string; line: string; text: string }[] = [
  { label: "needs", line: "border-accent", text: "text-accent" },
  { label: "fail loop", line: "border-dashed border-bad", text: "text-bad" },
  { label: "changes loop", line: "border-dashed border-warn", text: "text-warn" },
  { label: "timeout loop", line: "border-dotted border-warn", text: "text-warn" },
];

const corner = 10;

export function DagView({ graph }: { graph: Pick<PipelineTest, "nodes" | "edges"> }) {
  const layout = useMemo(() => layoutDag(graph.nodes, graph.edges), [graph]);
  if (layout.nodes.length === 0) return <p className="text-sm text-muted">No steps to draw.</p>;
  return (
    <div className="bg-bg">
      <Zoomable width={layout.width} height={layout.height} label="Pipeline graph">
        <svg role="img" aria-label="Pipeline graph" width={layout.width} height={layout.height} className="block">
          <defs>
            {markers.map((m) => (
              <marker
                key={m.id}
                id={m.id}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill={m.color} />
              </marker>
            ))}
          </defs>
          {layout.edges.map((e) => {
            const style = edgeStyle[e.kind];
            return (
              <path
                key={`${e.from}-${e.to}-${e.kind}`}
                d={e.path}
                fill="none"
                stroke={style.stroke}
                strokeWidth={1}
                strokeDasharray={style.dash}
                markerEnd={style.marker}
              />
            );
          })}
          {layout.nodes.map((n) => (
            <g key={n.id} transform={`translate(${n.x} ${n.y})`}>
              <rect x={0.5} y={0.5} width={NODE_W - 1} height={NODE_H - 1} fill="var(--color-panel)" stroke="var(--color-line-2)" />
              <path d={`M 0.5 ${corner} V 0.5 H ${corner}`} fill="none" stroke="var(--color-accent)" strokeWidth={2} />
              <path
                d={`M ${NODE_W - corner} ${NODE_H - 0.5} H ${NODE_W - 0.5} V ${NODE_H - corner}`}
                fill="none"
                stroke="var(--color-accent)"
                strokeWidth={2}
              />
              <text
                x={14}
                y={24}
                fill="var(--color-fg)"
                fontSize={13}
                fontWeight={600}
                fontFamily="var(--font-display)"
                letterSpacing="0.02em"
              >
                {n.id}
              </text>
              <text x={14} y={42} fill="var(--color-muted)" fontSize={11} fontFamily="var(--font-mono)">
                {n.kind}
                {n.bot ? ` · ${n.bot}` : ""}
              </text>
              {n.waits.length > 0 && (
                <text x={14} y={58} fill="var(--color-warn)" fontSize={10.5} fontFamily="var(--font-mono)">
                  until: {n.waits.join(", ")}
                </text>
              )}
            </g>
          ))}
        </svg>
      </Zoomable>
      <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1 border border-t-0 border-line px-3 py-2 font-mono text-2xs">
        {legend.map((l) => (
          <li key={l.label} className={`flex items-center gap-2 ${l.text}`}>
            <span aria-hidden="true" className={`w-5 border-t ${l.line}`} />
            {l.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
