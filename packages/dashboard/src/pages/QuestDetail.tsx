import { memo, useMemo, useState } from "react";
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
import {
  actions,
  button,
  dangerButton,
  field,
  ghostButton,
  muted,
  panelBody,
  panelHeader,
  panelTitle,
  pill,
  primaryButton,
  reason,
  statusLabel,
} from "../ui";

function PauseButton({ pending, onPause }: { pending: boolean; onPause: () => void }) {
  return (
    <button type="button" className={ghostButton} disabled={pending} onClick={onPause}>
      <ActionLabel icon="pause" label="Pause" />
    </button>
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
    canPause: !paused && !blocked && data.lane !== "cleared" && data.stage !== "done",
  };
}

function useQuestActions(id: string, onRestart: () => void) {
  const qc = useQueryClient();
  const refresh = () => void qc.invalidateQueries();
  const retry = useMutation({ mutationFn: () => api.retry(id), onSuccess: refresh });
  const restart = useMutation({
    mutationFn: () => api.restartQuest(id),
    onSuccess: () => {
      onRestart();
      refresh();
    },
  });
  const pauseQuest = useMutation({ mutationFn: () => api.pause(id), onSuccess: refresh });
  return { retry, restart, pauseQuest };
}

type QuestActions = ReturnType<typeof useQuestActions>;

function useTermination(id: string, lock: SubmissionLock) {
  const client = useQueryClient();
  const termination = useMutation({
    mutationFn: (action: "stop" | "reject") => api.act(id, action),
    onSuccess: () => client.invalidateQueries(),
    onSettled: lock.release,
  });
  return (action: "stop" | "reject") => {
    if (lock.acquire()) termination.mutate(action);
  };
}

function ActionBar({
  data,
  flags,
  controls,
  lock,
}: {
  data: QuestDetail;
  flags: Flags;
  controls: { mutations: QuestActions; onRestart: () => void; hasDecision: boolean };
  lock: SubmissionLock;
}) {
  const { pr, blocked, paused, canPause } = flags;
  const { mutations: m, onRestart, hasDecision } = controls;
  const terminate = useTermination(data.id, lock);
  return (
    <div className={actions}>
      {(blocked || paused) && (
        <button type="button" className={button} onClick={() => m.retry.mutate()}>
          <ActionLabel icon="play" label={paused ? "Resume now" : "Re-arise"} />
        </button>
      )}
      {canPause && <PauseButton pending={m.pauseQuest.isPending} onPause={() => m.pauseQuest.mutate()} />}
      {(blocked || paused) && (
        <button type="button" className={ghostButton} onClick={onRestart}>
          <ActionLabel icon="reset" label="Restart from beginning" />
        </button>
      )}
      {!hasDecision && (
        <button type="button" className={ghostButton} disabled={lock.pending} onClick={() => terminate("reject")}>
          <ActionLabel icon="close" label="Reject" />
        </button>
      )}
      <button type="button" className={dangerButton} disabled={lock.pending} onClick={() => terminate("stop")}>
        <ActionLabel icon="stop" label="Stop" />
      </button>
      {pr && (
        <ExternalLink href={pr.url}>
          Open PR
        </ExternalLink>
      )}
      {data.sessionId && <ExternalLink href={`openchamber://session/${encodeURIComponent(data.sessionId)}`}>Open in OpenChamber</ExternalLink>}
    </div>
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
      <textarea
        className={`${field} w-full resize-y`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Guidance for the agent"
        aria-label="Guidance for the agent"
        rows={3}
      />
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
      className="my-3 flex gap-2"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (value.trim()) steer.mutate(value);
      }}
    >
      <input
        className={`${field} flex-1`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Steer the agent"
        aria-label="Steer the agent"
      />
      <button type="submit" className={primaryButton}>
        <ActionLabel icon="send" label="Send" />
      </button>
    </form>
  );
}

function ProgressClock({ data }: { data: QuestDetail }) {
  const now = useNow();
  return <QuestProgress data={data} now={now} />;
}

function Elapsed({ data }: { data: QuestDetail }) {
  const now = useNow();
  if (data.startedAt === null) return null;
  return <span>{formatDuration(elapsedEnd(data, now) - data.startedAt)}</span>;
}

function TimelineClock({ id, live }: { id: string; live: boolean }) {
  const now = useNow(live);
  return <QuestTimeline questId={id} live={live} now={now} />;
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
  const [confirmRestart, setConfirmRestart] = useState(false);
  const m = useQuestActions(data.id, () => setConfirmRestart(false));
  const flags = flagsOf(data);
  const repository = useMemo(() => repositoryContext(data.facts), [data.facts]);
  const decision = useMemo(() => decisionOf(data), [data]);
  const activeAgents = useMemo(() => data.steps.flatMap((step) =>
    step.kind === "agent" && step.status === "running" && step.bot !== null
      ? [{ agent: step.bot, startedAt: step.enteredAt }]
      : []), [data.steps]);
  return (
    <RepositoryLinks.Provider value={repository}>
      <ProgressClock data={data} />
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
        <ActionBar data={data} flags={flags} lock={lock}
          controls={{ mutations: m, onRestart: () => setConfirmRestart(true), hasDecision: decision !== null }} />
      )} />
      {flags.needsGuidance && <GuidanceForm id={data.id} />}
      <Collapsible title="Details">
        <DetailLinks facts={data.facts} />
        <div className="border border-line bg-bg px-4 py-3">
          <Markdown text={data.prompt} />
        </div>
      </Collapsible>
      <TranscriptPanel key={`logs-${data.id}`} questId={data.id} running={data.activity === "active"} activeAgents={activeAgents} />
      <SteerForm id={data.id} />
      <TimelineClock id={data.id} live={data.activity === "active"} />
      <FactsPanel questId={data.id} facts={data.facts} />
      <Collapsible title="Events">
        <EventsTable events={data.events} />
      </Collapsible>
      <Presence show={confirmRestart}>
        <ConfirmDialog
          title="Restart from the beginning?"
          confirmLabel="Restart"
          danger
          disabled={m.restart.isPending}
          onConfirm={() => m.restart.mutate()}
          onCancel={() => setConfirmRestart(false)}
        >
          <p className="text-sm text-muted">Every step runs again. Re-arise continues from the step that failed instead.</p>
        </ConfirmDialog>
      </Presence>
    </RepositoryLinks.Provider>
  );
});

export function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error } = useQuery({ ...questDetailOptions(id), ...useQuestFallback() });
  return (
    <section aria-label="Quest detail" className="min-w-0">
      <button type="button" className={ghostButton} onClick={onClose}>← Back to Kanban</button>
      <div className={panelBody}>
        {error && <p role="alert" className={reason}>{error.message}</p>}
        <Reveal loading={!data && !error} fallback={<p className="pt-5 font-mono text-xs text-dim">Loading quest…</p>}>
        {data && <>
        <header className={panelHeader}>
          <div className="min-w-0">
            <span className={pill(data.status)}><Swap value={statusLabel(data.status)} /></span>
            <h2 className={`${panelTitle} line-clamp-2 wrap-anywhere`} title={data.title}>
              {shortTitle(data.title)}
            </h2>
          </div>
        </header>
        <DetailBody key={data.id} data={data} />
        </>}
        </Reveal>
      </div>
    </section>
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
