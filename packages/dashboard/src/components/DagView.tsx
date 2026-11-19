import type { PipelineTest } from "../apiTypes";
import type { DagNode } from "../dag";
import { useDagLayout } from "../useDagLayout";
import { GraphView } from "./GraphView";
import { GraphLegend } from "./GraphLegend";
import { edgeKindsOf } from "../graphStyle";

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
      <GraphLegend edges={edgeKindsOf(layout)} />
      <GraphView layout={layout} label="Pipeline graph" render={render} />
    </div>
  );
}
