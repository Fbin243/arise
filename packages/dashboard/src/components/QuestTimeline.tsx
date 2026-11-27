import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "../api";
import { formatDuration } from "../lanes";
import { placement, type Tone, timelineView, toneOf } from "../timeline";
import { formatTime } from "../time";
import { hint, num } from "../ui";
import { Collapsible } from "./Collapsible";

const FILL: Record<Tone, string> = {
  ok: "bg-ok",
  bad: "bg-bad",
  active: "bg-accent",
  wait: "bg-warn",
  idle: "bg-line-2",
};

const LIVE_REFRESH_MS = 3000;

export function QuestTimeline({ questId, live, now }: { questId: string; live: boolean; now: number }) {
  const { data } = useQuery({
    queryKey: ["timeline", questId],
    queryFn: () => api.timeline(questId),
    refetchInterval: live ? LIVE_REFRESH_MS : false,
  });
  const view = useMemo(() => timelineView(data?.transitions ?? [], live, now), [data?.transitions, live, now]);
  const costs = data?.costs ?? [];
  const byStep = useMemo(() => {
    const totals = new Map<string | null, number>();
    for (const cost of data?.costs ?? []) totals.set(cost.step, (totals.get(cost.step) ?? 0) + cost.usd);
    return totals;
  }, [data?.costs]);
  return (
    <Collapsible title="Timeline">
      {view.lanes.length === 0 ? (
        <p className={hint}>No step has started yet.</p>
      ) : (
        <div className="border border-line bg-bg px-3 py-2">
          <p className={`${num} mb-2 flex justify-between text-xs text-dim`}>
            <span>{formatTime(view.start)}</span>
            <span>{formatDuration(view.end - view.start)} · ${costs.reduce((total, cost) => total + cost.usd, 0).toFixed(3)}</span>
          </p>
          <ul className="m-0 grid list-none gap-1.5 p-0" aria-label="Step timeline">
            {view.lanes.map((lane) => (
              <li key={lane.stepId} className="grid grid-cols-[8rem_1fr_auto] items-center gap-3">
                <span className="truncate font-mono text-xs text-muted" title={lane.stepId}>
                  {lane.stepId}
                </span>
                <span className={`${num} col-start-3 row-start-1 whitespace-nowrap text-right text-xs text-muted`} title="Elapsed time including waits · recorded cost across all runs">
                  {formatDuration(lane.segments.reduce((total, segment) => total + segment.end - segment.start, 0))}
                  {" · $"}
                  {(byStep.get(lane.stepId) ?? 0).toFixed(3)}
                </span>
                <span className="relative col-start-2 row-start-1 block h-3 bg-panel-2">
                  {lane.segments.map((segment) => {
                    const box = placement(segment, view);
                    return (
                      <span
                        key={`${segment.state}-${segment.start}`}
                        role="img"
                        aria-label={`${lane.stepId} ${segment.state} for ${formatDuration(segment.end - segment.start)}`}
                        title={`${segment.state} ${formatTime(segment.start)} (${formatDuration(segment.end - segment.start)})`}
                        className={`absolute inset-y-0 min-w-0.5 ${FILL[toneOf(segment.state)]}`}
                        style={{ left: `${box.left}%`, width: `${box.width}%` }}
                      />
                    );
                  })}
                </span>
              </li>
            ))}
          </ul>
          {costs.some((cost) => cost.step === null) && (
            <p className={`${hint} mt-2`}>Not assigned to a step: ${costs.filter((cost) => cost.step === null).reduce((total, cost) => total + cost.usd, 0).toFixed(3)}</p>
          )}
        </div>
      )}
    </Collapsible>
  );
}
