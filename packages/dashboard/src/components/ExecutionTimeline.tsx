import { memo, useCallback, useDeferredValue, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type QuestStep, type TimelineTransition } from "../api";
import { storedAvatar, type StoredAvatar } from "../agent-avatar";
import { useScope } from "../scope";
import { executionRows, executions, type Execution, type ExecutionRow } from "../execution-timeline";
import { formatDuration } from "../lanes";
import { useNow } from "../pages/QuestBoard";
import { activeSegments, reuseSegments, sessionSegments, type SessionSegment } from "../session-segments";
import { TranscriptSessionView } from "../TranscriptPanel";
import { activeTranscriptTurns, type RunningTranscriptAgent, type TranscriptTurn } from "../transcript";
import { BackgroundJobs } from "../TranscriptEntryView";
import { backgroundJobs } from "../transcript-background";
import { TurnHeader } from "../TranscriptTurnHeader";
import { formatDateTime, formatTime } from "../time";
import { formatTimelineCost } from "../timeline-cost";
import { toneOf, type Tone } from "../timeline";
import { AgentAvatar } from "./AgentAvatar";
import { Icon } from "./Icon";
import { StepIo } from "./StepIo";

export interface ExecutionTimelineData {
  transitions: readonly TimelineTransition[];
  steps: readonly QuestStep[];
  costs?: readonly { step: string | null; usd: number }[];
}

const colors: Record<Tone, string> = {
  ok: "border-ok text-ok",
  bad: "border-bad text-bad",
  active: "border-accent text-accent",
  wait: "border-warn text-warn",
  idle: "border-line-2 text-dim",
};

function endingLabel(active: boolean, end: number | null | undefined): string {
  if (active) return "in progress";
  if (end === undefined || end === null) return "no end recorded";
  return formatTime(end);
}

function runLabel(runs: readonly Execution[]): string {
  const first = runs[0]?.attempt;
  const last = runs.at(-1)?.attempt;
  return first === last ? `run ${last}` : `runs ${first}–${last}`;
}

function segmentCounts(prompts: number, jobs: number): string {
  const parts = [prompts > 1 ? `${prompts} prompts` : "", jobs > 0 ? `${jobs} job ${jobs === 1 ? "result" : "results"}` : ""];
  return parts.filter(Boolean).map((part) => ` · ${part}`).join("");
}

function Marker({ agent, isAgent, avatar, color }: { agent: string | null | undefined; isAgent: boolean; avatar?: StoredAvatar | null; color: string }) {
  if (!isAgent) return <span className={`size-3 rotate-45 rounded-xs bg-current ${color}`} />;
  if (!agent) return <Icon name="bot" />;
  return <AgentAvatar id={agent} avatar={avatar} className="size-8" />;
}

function RowHeading({ row, order, active = false, avatar, cost }: { row: ExecutionRow; order: number; active?: boolean; avatar?: StoredAvatar | null; cost?: number }) {
  const { execution, turn } = row;
  const agent = turn?.session.agent ?? execution?.agent;
  const isAgent = turn !== undefined || execution?.isAgent === true;
  const color = execution ? colors[toneOf(execution.state)] : colors.idle;
  const now = useNow(active);
  const start = row.started;
  const end = turn ? turn.entries.at(-1)?.ts : execution?.ended;
  const durationEnd = active ? now : end;
  const endLabel = turn && !active && end !== undefined && end !== null ? `last log ${formatTime(end)}` : endingLabel(active, end);
  return (
    <span className="flex min-w-0 flex-1 items-start gap-2 whitespace-normal">
      <span aria-hidden="true" data-timeline-marker="" className={`relative z-1 flex size-8 shrink-0 items-center justify-center bg-bg-2 ${color}`}>
        <Marker agent={agent} isAgent={isAgent} avatar={avatar} color={color} />
        {isAgent && <span className={`absolute right-0 bottom-0 size-2.5 rounded-full border-2 bg-current ${color}`} />}
      </span>
      <span className="min-w-0 flex-1 py-0.5">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <span className="font-mono text-xs font-semibold wrap-anywhere">{execution?.stepId ?? agent ?? "Step"}</span>
          <span className="text-xs text-muted" title="Recorded cost across all runs of this step">
            {durationEnd !== null && durationEnd !== undefined && `${formatDuration(Math.max(0, durationEnd - start))} · `}
            {formatTimelineCost(cost)}
          </span>
        </span>
        <span data-timeline-meta="" className="mt-0.5 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono text-3xs font-normal text-dim [&_*]:text-3xs">
          <span title={`${formatDateTime(start)} → ${end === null || end === undefined ? endLabel : formatDateTime(end)}`}>{formatTime(start)} → {endLabel}</span>
          {execution && <span>{runLabel(turn?.runs ?? [execution])} · {execution.state}</span>}
          {turn && <>
            <TurnHeader turn={{ ...turn, order }} entries={turn.entries} compact />
            <span title={`session ${turn.session.sessionId}`}>part {turn.turnNumber}{segmentCounts(turn.prompts, turn.jobs)}</span>
          </>}
        </span>
      </span>
    </span>
  );
}

function TimelineHeading({ children, expanded, toggle }: { children: ReactNode; expanded: boolean; toggle: () => void }) {
  return <button type="button" data-timeline-toggle="" aria-expanded={expanded} className="flex min-w-0 flex-1 cursor-pointer bg-transparent text-left outline-offset-2 filter-none hover:bg-bg-3 active:bg-bg-3 focus-visible:outline-2 focus-visible:outline-accent" onClick={toggle}>{children}</button>;
}

function StepIoFor({ questId, step, expanded, onExpand }: { questId: string; step: QuestStep | undefined; expanded: boolean; onExpand: () => void }) {
  return step ? <StepIo questId={questId} step={step} expanded={expanded} onExpand={onExpand} /> : null;
}

export const ExecutionTimeline = memo(function ExecutionTimeline({ questId, turns: liveTurns, timeline: liveTimeline, activeAgents, stepId = null }: {
  questId: string;
  turns: readonly TranscriptTurn[];
  timeline: ExecutionTimelineData;
  activeAgents: readonly RunningTranscriptAgent[] | undefined;
  stepId?: string | null;
}) {
  const { scope } = useScope();
  const [selected, setSelected] = useState<{ questId: string; id: string | null }>();
  const expand = useCallback((id: string | null) => setSelected({ questId, id }), [questId]);
  const registry = useQuery({ queryKey: ["registry", "list", "agents", scope.repo], queryFn: () => api.registryList("agents", scope.repo), staleTime: 60_000 });
  const avatars = useMemo(() => new Map((registry.data?.items ?? []).map((item) => [item.id, storedAvatar(item.value["avatar"])])), [registry.data]);
  const turns = useDeferredValue(liveTurns);
  const timeline = useDeferredValue(liveTimeline);
  const previous = useRef<readonly SessionSegment[]>([]);
  const runs = useMemo(() => executions(timeline.transitions, timeline.steps), [timeline.transitions, timeline.steps]);
  const segments = useMemo(() => reuseSegments(previous.current, sessionSegments(turns, runs, timeline.steps)), [turns, runs, timeline.steps]);
  useLayoutEffect(() => { previous.current = segments; }, [segments]);
  const rows = useMemo(() => executionRows(runs, segments).filter((row) => stepId === null || row.execution === undefined || row.execution.stepId === stepId), [runs, segments, stepId]);
  const active = useMemo(() => activeSegments(segments, activeTranscriptTurns(turns, activeAgents)), [segments, turns, activeAgents]);
  const jobs = useMemo(() => backgroundJobs(turns.flatMap((turn) => turn.entries)), [turns]);
  const tail = segments.findLast((turn) => turn.entries.length > 0)?.id;
  const stepsById = useMemo(() => new Map(timeline.steps.map((step) => [step.id, step])), [timeline.steps]);
  const costs = useMemo(() => {
    const totals = new Map<string, number>();
    for (const cost of timeline.costs ?? []) {
      if (cost.step !== null) totals.set(cost.step, (totals.get(cost.step) ?? 0) + cost.usd);
    }
    return totals;
  }, [timeline.costs]);
  const latestRun = useMemo(() => new Map(runs.map((run) => [run.stepId, run.id])), [runs]);
  const ioStep = (execution: Execution | undefined) => execution && latestRun.get(execution.stepId) === execution.id ? stepsById.get(execution.stepId) : undefined;
  const pending = timeline.steps.filter((step) => step.status === "pending" && (stepId === null || step.id === stepId));
  const expanded = selected?.questId === questId ? selected.id : rows.at(-1)?.id;
  return (
    <BackgroundJobs.Provider value={jobs}>
      <ol data-transcript-turns="" aria-label="Step timeline" className="m-0 list-none p-0">
        {rows.map((row, index) => <li key={row.id} data-transcript-turn={row.id} data-log-turn={row.turn ? index + 1 : undefined} data-log-session={row.turn?.session.sessionId} className="relative min-w-0 pb-1 before:absolute before:top-5 before:bottom-0 before:left-7 before:border-l before:border-line last:before:hidden">
          {row.turn ? <>
            <TranscriptSessionView session={row.turn.session} turn={{ ...row.turn, order: index + 1 }} active={active.has(row.turn.id)} isTail={row.turn.id === tail} expanded={expanded === row.id} onExpand={expand} headingKey={`${row.execution?.id}:${row.execution?.state}:${row.execution?.ended}:${costs.get(row.execution?.stepId ?? "")}:${avatars.get(row.turn.session.agent)?.animal}:${avatars.get(row.turn.session.agent)?.color}`} heading={<TimelineHeading expanded={expanded === row.id} toggle={() => expand(expanded === row.id ? null : row.id)}><RowHeading row={row} order={index + 1} active={active.has(row.turn.id)} avatar={avatars.get(row.turn.session.agent)} cost={costs.get(row.execution?.stepId ?? "")} /></TimelineHeading>} />
          </> : <>
            <div className="px-3 py-1.5"><TimelineHeading expanded={expanded === row.id} toggle={() => expand(expanded === row.id ? null : row.id)}><RowHeading row={row} order={index + 1} active={activeAgents !== undefined && row.execution?.ended === null} avatar={avatars.get(row.execution?.agent ?? "")} cost={costs.get(row.execution?.stepId ?? "")} /></TimelineHeading></div>
            <StepIoFor questId={questId} step={ioStep(row.execution)} expanded={expanded === row.id} onExpand={() => expand(row.id)} />
          </>}
        </li>)}
        {rows.length === 0 && <li className="px-3 py-2 text-xs text-dim">No step has started yet.</li>}
        {pending.length > 0 && <li className="px-3 py-2 text-xs text-dim wrap-anywhere">{pending.length} steps not started · {pending.map((step) => step.id).join(", ")}</li>}
      </ol>
    </BackgroundJobs.Provider>
  );
});
