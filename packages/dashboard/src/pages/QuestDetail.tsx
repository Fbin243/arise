import { IconButton } from "../components/IconButton";
import { memo, useMemo, useState } from "react";
import { focusedStep, logsNote, stepEvents } from "../step-focus";
import { Presence } from "../components/Presence";
import { Reveal } from "../components/Reveal";
import { Swap } from "../components/Motion";
import { ActionLabel } from "../components/Icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, prOf, type QuestDetail } from "../api";
import { formatDuration } from "../lanes";
import { shortTitle } from "../title";
import { TranscriptPanel } from "../TranscriptPanel";
import { DecisionPanel, type SubmissionLock } from "../DecisionPanel";
import { decisionOf } from "../decision-context";
import { useNow } from "./QuestBoard";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useToast } from "../components/Toast";
import { FactsPanel } from "../components/FactsPanel";
import { EventsTable } from "../components/EventsTable";
import { Collapsible } from "../components/Collapsible";
import { QuestProgress } from "../components/QuestProgress";
import { QuestTimeline } from "../components/QuestTimeline";
import { Markdown } from "../components/Markdown";
import { ExternalLink } from "../components/ExternalLink";
import { RepositoryLinks } from "../components/LinkedText";
import { repositoryContext } from "../repository-links";
import { factLinks } from "../links";
import { questDetailOptions, useQuestFallback } from "../quest-queries";
import { routedBy } from "../routes-text";
import { PromptArea } from "../components/PromptArea";
import { WorkdirBrowser } from "../components/changes/WorkdirBrowser";
import { QuestChat } from "../components/QuestChat";
import {
  actions,
  ghostButton,
  muted,
  panelTitle,
  pill,
  primaryButton,
  reason,
  statusLabel,
} from "../ui";

function PauseButton({ pending, onPause }: { pending: boolean; onPause: () => void }) {
  return (
    <IconButton icon="pause" label="Pause" disabled={pending} onClick={onPause} />
  );
}

function elapsedEnd(data: { stage: string; updatedAt: number; pause?: { reason: string; at: number } | null }, now: number): number {
  if (data.stage === "done") return data.updatedAt;
  if (data.pause?.reason === "manual") return data.pause.at;
  return now;
}

interface Flags {
  pr: ReturnType<typeof prOf>;
  blocked: boolean;
  needsGuidance: boolean;
  paused: boolean;
  canPause: boolean;
}

function flagsOf(data: QuestDetail): Flags {
  const pr = prOf(data);
  const planState = data.plan?.state;
  const awaitingApproval = data.status === "awaiting_approval";
  const blocked = data.lane === "needs_you" && planState !== "asking" && planState !== "approval" && !awaitingApproval;
  const paused = data.pause !== null && data.pause !== undefined;
  return {
    pr,
    blocked,
    needsGuidance: blocked && pr === null,
    paused,
    canPause: !paused && !blocked && data.lane !== "done" && data.stage !== "done",
  };
}

const lockedActions = { stop: api.stop, reject: api.reject, retry: api.retry, restart: api.restartQuest };
type LockedAction = keyof typeof lockedActions;

function useLockedAction(id: string, lock: SubmissionLock, canStop: boolean, onConfirmedSuccess: () => void) {
  const client = useQueryClient();
  const toast = useToast();
  const mutation = useMutation({
    mutationFn: (action: LockedAction) => lockedActions[action](id),
    onSuccess: (_result, action) => {
      if (action === "stop") toast.push("ok", "Stop request submitted.");
      if (action === "restart" || action === "stop") onConfirmedSuccess();
      return client.invalidateQueries();
    },
    onSettled: lock.release,
  });
  const submit = (action: LockedAction) => {
    if (!canStop && (action === "stop" || action === "reject")) return;
    if (lock.acquire()) mutation.mutate(action);
  };
  return {
    submit,
    stopping: mutation.variables === "stop" && mutation.isPending,
    stopError: mutation.variables === "stop" ? mutation.error?.message : undefined,
  };
}

function ActionBar({
  quest: { id, title, lane },
  flags,
  hasDecision,
  lock,
}: {
  quest: Pick<QuestDetail, "id" | "title" | "lane">;
  flags: Flags;
  hasDecision: boolean;
  lock: SubmissionLock;
}) {
  const { pr, blocked, paused, canPause } = flags;
  const canStop = lane !== "done";
  const [confirmation, setConfirmation] = useState<"restart" | "stop" | null>(null);
  if (!canStop && confirmation === "stop") setConfirmation(null);
  const stopOpen = canStop && confirmation === "stop";
  const closeConfirmation = () => setConfirmation(null);
  const { submit, stopping, stopError } = useLockedAction(id, lock, canStop, closeConfirmation);
  const stopAlert = stopError === undefined ? null : (
    <p role="alert" className={`${reason} wrap-anywhere`}>Could not stop quest: {stopError}</p>
  );
  const client = useQueryClient();
  const pause = useMutation({ mutationFn: () => api.pause(id), onSuccess: () => client.invalidateQueries() });
  return (
    <>
    <div className={actions}>
      {(blocked || paused) && (
        <IconButton icon="play" label={paused ? "Resume now" : "Re-arise"} disabled={lock.pending} onClick={() => submit("retry")} />
      )}
      {canPause && <PauseButton pending={pause.isPending} onPause={() => pause.mutate()} />}
      {(blocked || paused) && (
        <IconButton icon="reset" label="Restart from beginning" disabled={lock.pending} onClick={() => setConfirmation("restart")} />
      )}
      {canStop && !hasDecision && (
        <IconButton icon="close" label="Reject" disabled={lock.pending} onClick={() => submit("reject")} />
      )}
      {canStop && <IconButton icon="stop" label="Stop" tone="danger" disabled={lock.pending} onClick={() => setConfirmation("stop")} />}
      {pr && (
        <ExternalLink href={pr.url}>
          Open PR
        </ExternalLink>
      )}
    </div>
    {!stopOpen && stopAlert}
    <Presence show={confirmation === "restart"}>
      <ConfirmDialog
        title="Restart from the beginning?"
        confirmLabel="Restart"
        danger
        disabled={lock.pending}
        onConfirm={() => submit("restart")}
        onCancel={closeConfirmation}
      >
        <p className="text-sm text-muted">Every step runs again. Re-arise continues from the step that failed instead.</p>
      </ConfirmDialog>
    </Presence>
    {canStop && <Presence show={stopOpen}>
      <ConfirmDialog
        title="Stop quest?"
        confirmLabel="Stop quest"
        confirmIcon="stop"
        danger
        disabled={lock.pending}
        onConfirm={() => submit("stop")}
        onCancel={closeConfirmation}
      >
        <div className="text-sm wrap-anywhere">
          <p className="font-medium">{title}</p>
          <p className="font-mono text-xs text-muted">Quest ID: {id}</p>
        </div>
        <p className="text-sm text-muted">Stopping interrupts this quest’s work and marks it as terminated.</p>
        <p role="status" className="text-sm text-muted empty:absolute">{stopping && "Submitting stop request…"}</p>
        {stopAlert}
      </ConfirmDialog>
    </Presence>}
    </>
  );
}

function GuidanceForm({ id }: { id: string }) {
  const [value, onChange] = useState("");
  const client = useQueryClient();
  const resume = useMutation({
    mutationFn: (text: string) => api.resumeQuest(id, text),
    onSuccess: async () => {
      onChange("");
      await client.invalidateQueries({ queryKey: ["quest", id] });
      await client.invalidateQueries({ queryKey: ["transcript", id] });
    },
  });
  return (
    <form
      className="my-3.5 flex flex-col gap-2"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (value.trim()) resume.mutate(value);
      }}
    >
      <PromptArea value={value} onChange={onChange} label="Guidance for the agent" />
      <button type="submit" className={primaryButton} disabled={resume.isPending}>
        <ActionLabel icon="play" label="Resume" showLabel />
      </button>
      {resume.error && <span className={reason}>{resume.error.message}</span>}
    </form>
  );
}

function SteerForm({ id }: { id: string }) {
  const [value, onChange] = useState("");
  const client = useQueryClient();
  const steer = useMutation({
    mutationFn: (text: string) => api.steer(id, text),
    onSuccess: async () => {
      onChange("");
      await client.invalidateQueries({ queryKey: ["quest", id] });
      await client.invalidateQueries({ queryKey: ["transcript", id] });
    },
  });
  return (
    <form
      className="my-3 flex items-end gap-2"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (value.trim()) steer.mutate(value);
      }}
    >
      <PromptArea value={value} onChange={onChange} label="Steer the agent" rows={2} className="flex-1" />
      <IconButton icon="send" label="Send" tone="primary" type="submit" disabled={steer.isPending} />
    </form>
  );
}

function ProgressClock({ data, picked, onPick }: { data: QuestDetail; picked: string | null; onPick: (id: string | null) => void }) {
  const now = useNow();
  return <QuestProgress data={data} now={now} picked={picked} onPick={onPick} />;
}

function Elapsed({ data }: { data: QuestDetail }) {
  const now = useNow();
  if (data.startedAt === null) return null;
  return <span>{formatDuration(elapsedEnd(data, now) - data.startedAt)}</span>;
}

function TimelineClock({ id, live, stepId }: { id: string; live: boolean; stepId: string | null }) {
  const now = useNow(live);
  return <QuestTimeline questId={id} live={live} now={now} stepId={stepId} />;
}

function SessionIds({ data }: { data: QuestDetail }) {
  const transcript = useQuery({
    queryKey: ["transcript", data.id],
    queryFn: () => api.transcript(data.id),
    enabled: false,
    select: (value) => value.sessions.map((session) => session.sessionId),
  });
  const sessions = useMemo(() => [...new Set([...data.sessions, ...(transcript.data ?? [])])], [data.sessions, transcript.data]);
  return sessions.map((id) => <span key={id} className="select-all wrap-anywhere">session {id}</span>);
}

const DetailBody = memo(function DetailBody({ data }: { data: QuestDetail }) {
  const flags = flagsOf(data);
  const repository = useMemo(() => repositoryContext(data.facts), [data.facts]);
  const decision = useMemo(() => decisionOf(data), [data]);
  const [picked, setPicked] = useState<string | null>(null);
  const focus = useMemo(() => focusedStep(data.steps, picked), [data.steps, picked]);
  const events = useMemo(() => focus === null ? data.events : stepEvents(focus, data.events), [focus, data.events]);
  const activeAgents = useMemo(() => data.steps.flatMap((step) =>
    step.kind === "agent" && step.status === "running" && step.bot !== null && (focus === null || focus.id === step.id)
      ? [{ agent: step.bot, startedAt: step.enteredAt }]
      : []), [data.steps, focus]);
  return (
    <RepositoryLinks.Provider value={repository}>
      <ProgressClock data={data} picked={picked} onPick={setPicked} />
      <p className={`mt-1 mb-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs ${muted}`}>
        <span className="min-w-0 wrap-anywhere text-muted">{data.branch ?? "no repository"}</span>
        <span>${data.costUsd.toFixed(2)}</span>
        <span className="select-all wrap-anywhere">quest {data.id}</span>
        {data.route !== null && <span>Routed by {routedBy(data.route)}</span>}
        <SessionIds data={data} />
        <Elapsed data={data} />
      </p>
      {data.needsHumanReason && decision?.kind !== "pr" && <p className={`${reason} mb-3`}>{data.needsHumanReason}</p>}
      <DecisionPanel id={data.id} decision={decision} toolbar={(lock) => (
        <ActionBar quest={data} flags={flags} lock={lock} hasDecision={decision !== null} />
      )} />
      {flags.needsGuidance && <GuidanceForm id={data.id} />}
      <QuestChat key={`chat-${data.id}`} quest={data} />
      <Collapsible title="Details">
        <DetailLinks facts={data.facts} />
        <div className="border border-line bg-bg px-4 py-3">
          <Markdown text={data.prompt} />
        </div>
      </Collapsible>
      {focus !== null && focus.sessionIds.length === 0 ? (
        <Collapsible title="Logs"><p className={`${muted} py-1.5 text-sm`}>{logsNote(focus)}</p></Collapsible>
      ) : (
        <TranscriptPanel key={`logs-${data.id}`} questId={data.id} running={data.activity === "active"} activeAgents={activeAgents} sessionIds={focus?.sessionIds ?? null} />
      )}
      <SteerForm id={data.id} />
      <TimelineClock id={data.id} live={data.activity === "active"} stepId={focus?.id ?? null} />
      {focus === null && <FactsPanel questId={data.id} facts={data.facts} />}
      <Collapsible title={focus === null ? "Events" : `Events · ${focus.id}`}>
        <EventsTable events={events} />
      </Collapsible>
    </RepositoryLinks.Provider>
  );
});

export function Detail({ id, onClose, initialPath }: { id: string; onClose: () => void; initialPath?: string | null | undefined }) {
  const { data, error } = useQuery({ ...questDetailOptions(id), ...useQuestFallback() });
  const back = <button type="button" className={ghostButton} onClick={onClose}>← Back to Kanban</button>;
  const head = data && <>{back}<QuestHeader data={data} /></>;
  return (
    <section aria-label="Quest detail" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Reveal className="flex min-h-0 flex-1 flex-col [&>div]:flex [&>div]:min-h-0 [&>div]:flex-1 [&>div]:flex-col [&>div]:gap-0" loading={!data && !error} fallback={<div className="p-3">{back}<p className="pt-5 font-mono text-xs text-dim">Loading quest…</p></div>}>
        {error && <div className="p-3">{back}<p role="alert" className={reason}>{error.message}</p></div>}
        {data && ((data.worktree !== null || data.branch !== null) ?
          <WorkdirBrowser key={data.id} questId={data.id} live={data.activity === "active"} initialPath={initialPath} header={head}>
            <DetailBody data={data} />
          </WorkdirBrowser> :
          <div role="region" aria-label="Quest content" tabIndex={0} className="relative min-h-0 flex-1 overflow-auto">
            <div className="sticky top-0 z-2 border-b border-line bg-bg-2">{head}</div>
            <div className="p-3 pb-5"><DetailBody key={data.id} data={data} /></div>
          </div>)}
        </Reveal>
      </div>
    </section>
  );
}

function QuestHeader({ data }: { data: QuestDetail }) {
  return (
    <header className="flex min-w-0 items-start justify-between gap-3 px-3 pt-2 pb-3">
      <div className="min-w-0">
        <span className={pill(data.status)}><Swap value={statusLabel(data.status)} /></span>
        <h2 className={`${panelTitle} line-clamp-2 wrap-anywhere`} title={data.title}>
          {shortTitle(data.title)}
        </h2>
      </div>
    </header>
  );
}

function DetailLinks({ facts }: { facts: Record<string, unknown> }) {
  const links = factLinks(facts);
  if (links.length === 0) return null;
  return (
    <ul aria-label="Links" className="m-0 mb-2 flex list-none flex-wrap gap-2 p-0">
      {links.map((l) => (
        <li key={l.key}>
          <ExternalLink
            href={l.href}
            title={l.href}
            className="inline-flex min-h-8 items-center gap-1.5 border border-edge bg-panel px-2.5 text-sm text-accent hover:text-accent-hi"
          >
            {l.label}
            <span aria-hidden="true">↗</span>
          </ExternalLink>
        </li>
      ))}
    </ul>
  );
}
