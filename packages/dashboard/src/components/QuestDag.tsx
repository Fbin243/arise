import { useCallback, useMemo } from "react";
import type { QuestStep } from "../api";
import type { DagNode } from "../dag";
import { formatDuration } from "../lanes";
import { questGraph, STEP_TONE, type StepTone, stepSummary } from "../progress";
import { useDagLayout } from "../use-dag-layout";
import { GraphView } from "./GraphView";
import { GraphLegend } from "./GraphLegend";
import { RunningIndicator } from "./RunningIndicator";
import { edgeKindsOf } from "../graph-style";

const toneBorder: Record<StepTone, string> = {
  ok: "border-ok/60 before:bg-ok",
  bad: "border-bad/70 before:bg-bad",
  warn: "border-warn/60 before:bg-warn",
  accent: "border-accent before:bg-accent",
  idle: "border-line-2 before:bg-line-2",
};

const toneText: Record<StepTone, string> = {
  ok: "text-ok",
  bad: "text-bad",
  warn: "text-warn",
  accent: "text-accent",
  idle: "text-muted",
};

interface Props {
  steps: QuestStep[];
  now: number;
  selected: string | null;
  onSelect: (id: string) => void;
}

export function QuestDag({ steps, now, selected, onSelect }: Props) {
  const byId = useMemo(() => new Map(steps.map((s) => [s.id, s])), [steps]);
  const graph = useMemo(() => questGraph(steps), [steps]);
  const { layout } = useDagLayout(graph.nodes, graph.edges);
  const render = useCallback(
    (n: DagNode) => {
      const step = byId.get(n.id);
      if (step === undefined) return null;
      const tone = STEP_TONE[step.status];
      const on = selected === n.id;
      return (
        <button
          type="button"
          aria-pressed={on}
          aria-label={`${n.id}: ${step.status}`}
          onClick={() => onSelect(n.id)}
          className={`relative flex size-full cursor-pointer flex-col justify-center gap-0.5 overflow-hidden border py-1 pr-2 pl-3.5 text-left before:absolute before:inset-y-0 before:left-0 before:w-0.75 before:content-[''] ${toneBorder[tone]} ${on ? "bg-panel-2 outline outline-1 outline-offset-1 outline-fg/40" : "bg-panel hover:bg-panel-2"}`}
        >
          <span className="flex min-w-0 items-center gap-1 font-display text-md leading-tight font-semibold">
            {tone === "accent" && <RunningIndicator compact decorative />}
            <span className="truncate">{n.id}</span>
          </span>
          <span className="truncate font-mono text-2xs text-muted">
            {n.kind}
            {n.bot ? ` · ${n.bot}` : ""}
          </span>
          <span className={`truncate font-mono text-2xs ${toneText[tone]}`}>{stepSummary(step, now, formatDuration)}</span>
        </button>
      );
    },
    [byId, selected, onSelect, now],
  );
  const tones = useMemo(() => [...new Set(steps.filter((s) => s.kind !== null).map((s) => STEP_TONE[s.status]))], [steps]);
  if (layout.nodes.length === 0) return null;
  return (
    <div>
      <GraphLegend edges={edgeKindsOf(layout)} tones={tones} />
      <GraphView layout={layout} label="Quest pipeline graph" render={render} />
    </div>
  );
}
