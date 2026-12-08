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

export function QuestTimeline({ questId, live, now, stepId = null }: { questId: string; live: boolean; now: number; stepId?: string | null }) {
  const { data } = useQuery({
    queryKey: ["timeline", questId],
    queryFn: () => api.timeline(questId),
    refetchInterval: live ? LIVE_REFRESH_MS : false,
  });
  const view = useMemo(() => timelineView(data?.transitions ?? [], live, now), [data?.transitions, live, now]);
  const costs = useMemo(() => (data?.costs ?? []).filter((cost) => stepId === null || cost.step === stepId), [data?.costs, stepId]);
  const byStep = useMemo(() => {
    const totals = new Map<string | null, number>();
    for (const cost of data?.costs ?? []) totals.set(cost.step, (totals.get(cost.step) ?? 0) + cost.usd);
    return totals;
  }, [data?.costs]);
  const lanes = useMemo(
    () =>
      view.lanes
        .map((lane) => {
          const segments = lane.segments.filter((segment) => toneOf(segment.state) !== "idle");
          const elapsed = segments.reduce((total, segment) => total + segment.end - segment.start, 0);
          return { lane, segments, elapsed };
        })
        .filter(({ lane, segments }) => segments.length > 0 && (stepId === null || lane.stepId === stepId)),
    [view.lanes, stepId],
  );
  return (
    <Collapsible title="Timeline">
      {lanes.length === 0 ? (
        <p className={hint}>{stepId === null ? "No step has started yet." : "This step has not started yet."}</p>
      ) : (
        <div className="border border-line bg-bg px-3 py-2">
          <p className={`${num} mb-2 flex justify-between text-xs text-dim`}>
            <span>{formatTime(view.start)}</span>
            <span>{formatDuration(view.end - view.start)} · ${costs.reduce((total, cost) => total + cost.usd, 0).toFixed(3)}</span>
          </p>
          <ul className="m-0 grid list-none gap-1.5 p-0" aria-label="Step timeline">
            {lanes.map(({ lane, segments, elapsed }) => {
              const cost = byStep.get(lane.stepId) ?? 0;
              return (
              <li key={lane.stepId} className="grid grid-cols-[9rem_1fr_9rem] items-center gap-3">
                <span className="truncate font-mono text-xs text-muted" title={lane.stepId}>
                  {lane.stepId}
                </span>
                <span className={`${num} col-start-3 row-start-1 whitespace-nowrap text-right text-xs text-muted`} title="Time spent running or waiting · recorded cost across all runs">
                  {formatDuration(elapsed)}
                  {cost > 0 && <span className="text-dim">{` · $${cost.toFixed(2)}`}</span>}
                </span>
                <span className="relative col-start-2 row-start-1 block h-2 rounded-sm bg-panel-2">
                  {segments.map((segment) => {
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
              );
            })}
          </ul>
          {stepId === null && costs.some((cost) => cost.step === null) && (
            <p className={`${hint} mt-2`}>Not assigned to a step: ${costs.filter((cost) => cost.step === null).reduce((total, cost) => total + cost.usd, 0).toFixed(3)}</p>
          )}
        </div>
      )}
    </Collapsible>
  );
}
