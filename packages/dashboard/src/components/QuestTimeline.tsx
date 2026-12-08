import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { api, type QuestStep } from "../api";
import { TranscriptPanel } from "../TranscriptPanel";
import type { TranscriptTurn } from "../transcript";
import { ExecutionTimeline } from "./ExecutionTimeline";

export function QuestTimeline({ questId, live, steps }: { questId: string; live: boolean; steps: readonly QuestStep[] }) {
  const { data, error } = useQuery({
    queryKey: ["timeline", questId],
    queryFn: () => api.timeline(questId),
    refetchInterval: live ? 3000 : false,
  });
  const timeline = useMemo(() => ({ transitions: data?.transitions ?? [], steps }), [data?.transitions, steps]);
  const activeAgents = useMemo(() => steps.flatMap((step) =>
    step.kind === "agent" && step.status === "running" && step.bot !== null
      ? [{ agent: step.bot, startedAt: step.enteredAt }] : []), [steps]);
  const renderTurns = useCallback((turns: readonly TranscriptTurn[]) => <ExecutionTimeline questId={questId} turns={turns} timeline={timeline} activeAgents={live ? activeAgents : undefined} />, [questId, timeline, live, activeAgents]);
  const total = data?.costs.reduce((sum, cost) => sum + cost.usd, 0) ?? 0;
  return (
    <>
      {error && <p role="alert" className="text-xs text-bad">{error.message}</p>}
      <TranscriptPanel questId={questId} running={live} activeAgents={activeAgents} renderTurns={renderTurns} summary={<span className="font-mono text-xs text-dim">${total.toFixed(3)}</span>} />
    </>
  );
}
