import type { PipelineTest } from "../apiTypes";
import type { DagNode } from "../dag";
import { useDagLayout } from "../useDagLayout";
import { FlowGraph } from "./FlowGraph";

const legend: { label: string; line: string; text: string }[] = [
  { label: "needs", line: "border-accent", text: "text-accent" },
  { label: "fail loop", line: "border-dashed border-bad", text: "text-bad" },
  { label: "changes loop", line: "border-dashed border-warn", text: "text-warn" },
  { label: "timeout loop", line: "border-dotted border-warn", text: "text-warn" },
];

function StepBox({ node }: { node: DagNode }) {
  return (
    <div className="frame flex size-full flex-col justify-center gap-0.5 border border-line-2 bg-panel px-3.5">
      <span className="truncate font-display text-md font-semibold tracking-wide text-fg">{node.id}</span>
      <span className="truncate font-mono text-2xs text-muted">
        {node.kind}
        {node.bot ? ` · ${node.bot}` : ""}
      </span>
      {node.waits.length > 0 && <span className="truncate font-mono text-2xs text-warn">until: {node.waits.join(", ")}</span>}
    </div>
  );
}

const render = (n: DagNode) => <StepBox node={n} />;

export function DagView({ graph }: { graph: Pick<PipelineTest, "nodes" | "edges"> }) {
  const { layout, ready, error } = useDagLayout(graph.nodes, graph.edges);
  if (error !== null) return <p className="text-sm text-bad">Could not lay out the graph: {error}</p>;
  if (!ready) return <p className="text-sm text-muted">Laying out graph…</p>;
  if (layout.nodes.length === 0) return <p className="text-sm text-muted">No steps to draw.</p>;
  return (
    <div>
      <FlowGraph layout={layout} label="Pipeline graph" render={render} />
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
