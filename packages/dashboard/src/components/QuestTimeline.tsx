import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { api, type QuestStep } from "../api";
import { logsNote } from "../step-focus";
import { TranscriptPanel } from "../TranscriptPanel";
import type { TranscriptTurn } from "../transcript";
import { formatTimelineCost } from "../timeline-cost";
import { ExecutionTimeline } from "./ExecutionTimeline";

const LIVE_REFRESH_MS = 3000;

export function QuestTimeline({ questId, live, steps, focus = null }: { questId: string; live: boolean; steps: readonly QuestStep[]; focus?: QuestStep | null }) {
  const { data, error } = useQuery({
    queryKey: ["timeline", questId],
    queryFn: () => api.timeline(questId),
    refetchInterval: live ? LIVE_REFRESH_MS : false,
  });
  const timeline = useMemo(() => ({ transitions: data?.transitions ?? [], costs: data?.costs ?? [], steps }), [data?.transitions, data?.costs, steps]);
  const activeAgents = useMemo(() => steps.flatMap((step) =>
    step.kind === "agent" && step.status === "running" && step.bot !== null && (focus === null || focus.id === step.id)
      ? [{ agent: step.bot, startedAt: step.enteredAt }] : []), [steps, focus]);
  const renderTurns = useCallback((turns: readonly TranscriptTurn[]) => <>
    {focus !== null && focus.sessionIds.length === 0 && <p className="py-1.5 text-sm text-muted">{logsNote(focus)}</p>}
    <ExecutionTimeline questId={questId} turns={turns} timeline={timeline} activeAgents={live ? activeAgents : undefined} stepId={focus?.id ?? null} />
  </>, [questId, timeline, live, activeAgents, focus]);
  const total = data?.costs.reduce((sum, cost) => sum + (focus === null || cost.step === focus.id ? cost.usd : 0), 0) ?? 0;
  return (
    <>
      {error && <p role="alert" className="text-xs text-bad">{error.message}</p>}
      <TranscriptPanel questId={questId} running={live} activeAgents={activeAgents} sessionIds={focus?.sessionIds ?? null} renderTurns={renderTurns} summary={<span className="text-xs text-dim">{formatTimelineCost(total)}</span>} />
    </>
  );
}
