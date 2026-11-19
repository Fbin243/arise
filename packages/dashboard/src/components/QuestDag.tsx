import { useMemo } from "react";
import type { QuestStep } from "../apiTypes";
import { layoutDag, NODE_H, NODE_W, type DagEdge } from "../dag";
import { formatDuration } from "../lanes";
import { Zoomable } from "./Zoomable";
import { questGraph, STEP_TONE, stepSummary, type StepTone } from "../progress";

const edgeStyle: Record<DagEdge["kind"], { stroke: string; dash: string | undefined }> = {
  needs: { stroke: "var(--color-line-2)", dash: undefined },
  fail: { stroke: "var(--color-bad)", dash: "4 4" },
  changes: { stroke: "var(--color-warn)", dash: "4 4" },
  timeout: { stroke: "var(--color-warn)", dash: "2 3" },
};

const toneBorder: Record<StepTone, string> = {
  ok: "border-ok/60 before:bg-ok",
  bad: "border-bad/70 before:bg-bad",
  warn: "border-warn/60 before:bg-warn",
  accent: "animate-pulse border-accent before:bg-accent",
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
  const layout = useMemo(() => {
    const g = questGraph(steps);
    return layoutDag(g.nodes, g.edges);
  }, [steps]);
  if (layout.nodes.length === 0) return null;
  return (
    <Zoomable width={layout.width} height={layout.height} label="Quest progress graph">
      <div className="relative" style={{ width: layout.width, height: layout.height }}>
        <svg aria-hidden="true" width={layout.width} height={layout.height} className="absolute inset-0">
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
              />
            );
          })}
        </svg>
        <ol className="m-0 list-none p-0">
          {layout.nodes.map((n) => {
            const step = byId.get(n.id);
            if (step === undefined) return null;
            const tone = STEP_TONE[step.status];
            const on = selected === n.id;
            return (
              <li key={n.id} className="absolute" style={{ left: n.x, top: n.y, width: NODE_W, height: NODE_H }}>
                <button
                  type="button"
                  aria-pressed={on}
                  aria-label={`${n.id}: ${step.status}`}
                  onClick={() => onSelect(n.id)}
                  className={`relative flex size-full cursor-pointer flex-col justify-center gap-0.5 overflow-hidden border py-1 pr-2 pl-3.5 text-left before:absolute before:inset-y-0 before:left-0 before:w-0.75 before:content-[''] ${toneBorder[tone]} ${on ? "bg-panel-2 outline outline-1 outline-offset-1 outline-fg/40" : "bg-panel hover:bg-panel-2"}`}
                >
                  <span className="truncate font-display text-md leading-tight font-semibold">{n.id}</span>
                  <span className="truncate font-mono text-2xs text-muted">
                    {n.kind}
                    {n.bot ? ` · ${n.bot}` : ""}
                  </span>
                  <span className={`truncate font-mono text-2xs ${toneText[tone]}`}>{stepSummary(step, now, formatDuration)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </Zoomable>
  );
}
