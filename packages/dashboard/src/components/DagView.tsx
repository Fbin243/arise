import type { PipelineTest } from "../api";
import type { DagNode } from "../dag";
import { memo, useCallback, type ReactNode } from "react";
import { useDagLayout } from "../use-dag-layout";
import { GraphView } from "./GraphView";
import { GraphLegend } from "./GraphLegend";
import { edgeKindsOf } from "../graph-style";
import { ActionLabel } from "./Icon";

interface Select {
  selected?: string | null;
  onSelect?: (id: string) => void;
  onEdit?: (id: string) => void;
  onDelete?: (id: string) => void;
}

const stepAction = "inline-flex h-6 min-w-6 cursor-pointer items-center justify-center border bg-panel px-1 focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-55";

function StepActions({ id, onEdit, onDelete }: Pick<Select, "onEdit" | "onDelete"> & { id: string }) {
  return (
    <div data-graph-node-action="" className="absolute top-full left-0 z-10 flex gap-1">
      {onEdit && <button type="button" className={`${stepAction} border-edge text-fg hover:border-accent hover:text-accent`} onClick={(e) => {
        e.currentTarget.focus();
        onEdit(id);
      }}><ActionLabel icon="edit" label={`Edit step ${id}`} /></button>}
      {onDelete && <button type="button" className={`${stepAction} border-bad/50 text-bad hover:border-bad`} onClick={(e) => {
        e.currentTarget.focus();
        onDelete(id);
      }}><ActionLabel icon="delete" label={`Delete step ${id}`} /></button>}
    </div>
  );
}

function StepBox({ node, selected, onSelect, onEdit, onDelete }: { node: DagNode } & Select) {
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
    <>
      <button
        type="button"
        aria-pressed={on}
        aria-label={`Select step ${node.id}`}
        onClick={() => onSelect(node.id)}
        className={`frame flex size-full cursor-pointer flex-col justify-center gap-0.5 border px-3.5 text-left ${on ? "border-accent bg-panel-2" : "border-line-2 bg-panel hover:bg-panel-2"}`}
      >
        {body}
      </button>
      {on && (onEdit !== undefined || onDelete !== undefined) && <StepActions id={node.id} onEdit={onEdit} onDelete={onDelete} />}
    </>
  );
}

export const DagView = memo(function DagView({ graph, selected, onSelect, onEdit, onDelete, toolbarAction }: {
  graph: Pick<PipelineTest, "nodes" | "edges">; toolbarAction?: ReactNode;
} & Select) {
  const { layout, ready, error } = useDagLayout(graph.nodes, graph.edges);
  const render = useCallback((n: DagNode) => <StepBox node={n} selected={selected} onSelect={onSelect} onEdit={onEdit} onDelete={onDelete} />,
    [selected, onSelect, onEdit, onDelete]);
  if (error !== null) return <p className="text-sm text-bad">Could not lay out the graph: {error}</p>;
  if (!ready) return <p className="text-sm text-muted">Laying out graph…</p>;
  if (layout.nodes.length === 0) return <p className="text-sm text-muted">No steps to draw.</p>;
  return (
    <div>
      <GraphLegend edges={edgeKindsOf(layout)} />
      <GraphView layout={layout} label="Pipeline graph" render={render} toolbarAction={toolbarAction} />
    </div>
  );
});
