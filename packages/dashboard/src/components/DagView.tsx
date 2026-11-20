import type { PipelineTest } from "../api-types";
import type { DagNode } from "../dag";
import { useDagLayout } from "../use-dag-layout";
import { GraphView } from "./GraphView";
import { GraphLegend } from "./GraphLegend";
import { edgeKindsOf } from "../graph-style";

interface Select {
  selected?: string | null;
  onSelect?: (id: string) => void;
}

function StepBox({ node, selected, onSelect }: { node: DagNode } & Select) {
  const body = (
    <>
      <span className="truncate font-display text-md font-semibold tracking-wide text-fg">{node.id}</span>
      <span className="truncate font-mono text-2xs text-muted">
        {node.kind}
        {node.bot ? ` · ${node.bot}` : ""}
      </span>
      {node.waits.length > 0 && <span className="truncate font-mono text-2xs text-warn">until: {node.waits.join(", ")}</span>}
    </>
  );
  if (onSelect === undefined) {
    return <div className="frame flex size-full flex-col justify-center gap-0.5 border border-line-2 bg-panel px-3.5">{body}</div>;
  }
  const on = selected === node.id;
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`Show ${node.id} in YAML`}
      onClick={() => onSelect(node.id)}
      className={`frame flex size-full cursor-pointer flex-col justify-center gap-0.5 border px-3.5 text-left ${on ? "border-accent bg-panel-2" : "border-line-2 bg-panel hover:bg-panel-2"}`}
    >
      {body}
    </button>
  );
}

export function DagView({ graph, selected, onSelect }: { graph: Pick<PipelineTest, "nodes" | "edges"> } & Select) {
  const { layout, ready, error } = useDagLayout(graph.nodes, graph.edges);
  if (error !== null) return <p className="text-sm text-bad">Could not lay out the graph: {error}</p>;
  if (!ready) return <p className="text-sm text-muted">Laying out graph…</p>;
  if (layout.nodes.length === 0) return <p className="text-sm text-muted">No steps to draw.</p>;
  const render = (n: DagNode) => <StepBox node={n} selected={selected} onSelect={onSelect} />;
  return (
    <div>
      <GraphLegend edges={edgeKindsOf(layout)} />
      <GraphView layout={layout} label="Pipeline graph" render={render} />
    </div>
  );
}
