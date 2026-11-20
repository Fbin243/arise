import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, prOf, type QuestDetail } from "../api";
import { formatDuration } from "../lanes";
import { shortTitle } from "../title";
import { LivePanel } from "../LivePanel";
import { TranscriptPanel } from "../TranscriptPanel";
import { PlanPanel } from "../PlanPanel";
import { CloseButton } from "../components/Page";
import { useNow } from "./QuestBoard";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FactsPanel } from "../components/FactsPanel";
import { EventsTable } from "../components/EventsTable";
import { Collapsible } from "../components/Collapsible";
import { QuestProgress } from "../components/QuestProgress";
import { Markdown } from "../components/Markdown";
import { factLinks } from "../links";
import { useLockPageScroll } from "../use-lock-page-scroll";
import {
  actions,
  button,
  dangerButton,
  field,
  ghostButton,
  muted,
  panelBody,
  panelFull,
  panelHeader,
  panelTitle,
  pill,
  primaryButton,
  reason,
  statusLabel,
  td,
  th,
  table,
  tableBox,
} from "../ui";

function PauseButton({ pending, onPause }: { pending: boolean; onPause: () => void }) {
  return (
    <button type="button" className={ghostButton} disabled={pending} onClick={onPause}>
      Pause
    </button>
  );
}

function elapsedEnd(data: { stage: string; updatedAt: number; pause?: { reason: string; at: number } | null }, now: number): number {
  if (data.stage === "done") return data.updatedAt;
  if (data.pause?.reason === "manual") return data.pause.at;
  return now;
}

export function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [guidance, setGuidance] = useState("");
  const [confirmRestart, setConfirmRestart] = useState(false);
  const now = useNow();
  useLockPageScroll();
  const { data } = useQuery({ queryKey: ["quest", id], queryFn: () => api.quest(id) });
  const transcript = useQuery({
    queryKey: ["transcript", id],
    queryFn: () => api.transcript(id),
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
  const act = useMutation({
    mutationFn: (a: "approve" | "reject" | "stop" | "retry") => api.act(id, a),
    onSuccess: () => qc.invalidateQueries(),
  });
  const steer = useMutation({
    mutationFn: (t: string) => api.steer(id, t),
    onSuccess: () => {
      setText("");
      void qc.invalidateQueries();
    },
  });
  const restart = useMutation({
    mutationFn: () => api.restartQuest(id),
    onSuccess: () => {
      setConfirmRestart(false);
      void qc.invalidateQueries();
    },
  });
  const pauseQuest = useMutation({
    mutationFn: () => api.pause(id),
    onSuccess: () => qc.invalidateQueries(),
  });
  const resume = useMutation({
    mutationFn: (t: string) => api.resumeQuest(id, t),
    onSuccess: () => {
      setGuidance("");
      void qc.invalidateQueries();
    },
  });
  if (!data)
    return (
      <aside className={panelFull} aria-label="Quest" data-scroll-panel>
        <div className={panelBody}>
          <p className="pt-5 font-mono text-xs text-dim">Loading quest…</p>
        </div>
      </aside>
    );
  const sessionIds = [...new Set([...data.sessions, ...(transcript.data?.sessions.map((s) => s.sessionId) ?? [])])];
  const pr = prOf(data);
  const planState = data.plan?.state;
  const awaitingApproval = data.status === "awaiting_approval";
  const blocked = data.lane === "needs_you" && planState !== "asking" && planState !== "approval" && !awaitingApproval;
  const needsGuidance = blocked && pr === null;
  const paused = data.pause !== null && data.pause !== undefined;
  const canPause = !paused && !blocked && data.lane !== "cleared" && data.stage !== "done";
  const canApprove = data.lane === "needs_you" && (pr !== null || planState === "approval" || awaitingApproval);
  return (
    <aside className={panelFull} aria-label="Quest" data-scroll-panel>
      <div className={panelBody}>
        <header className={panelHeader}>
          <div className="min-w-0">
            <span className={pill(data.status)}>{statusLabel(data.status)}</span>
            <h2 className={`${panelTitle} line-clamp-2 wrap-anywhere`} title={data.title}>
              {shortTitle(data.title)}
            </h2>
          </div>
          <CloseButton label="Close quest" onClick={onClose} />
        </header>
        <QuestProgress data={data} now={now} />
        <p className={`mt-1 mb-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs ${muted}`}>
          <span className="min-w-0 wrap-anywhere text-muted">{data.branch ?? "no repository"}</span>
          <span>${data.costUsd.toFixed(2)}</span>
          <span className="select-all wrap-anywhere">quest {data.id}</span>
          {sessionIds.map((sid) => (
            <span key={sid} className="select-all wrap-anywhere">
              session {sid}
            </span>
          ))}
          {data.startedAt !== null && <span>{formatDuration(elapsedEnd(data, now) - data.startedAt)}</span>}
        </p>
        {data.needsHumanReason && <p className={`${reason} mb-3`}>{data.needsHumanReason}</p>}
        <div className={actions}>
          {canApprove && (
            <button type="button" className={primaryButton} onClick={() => act.mutate("approve")}>
              {planState === "approval" ? "Approve plan" : "Approve"}
            </button>
          )}
          {(blocked || paused) && (
            <button type="button" className={button} onClick={() => act.mutate("retry")}>
              {paused ? "Resume now" : "Re-arise"}
            </button>
          )}
          {canPause && <PauseButton pending={pauseQuest.isPending} onPause={() => pauseQuest.mutate()} />}
          {(blocked || paused) && (
            <button type="button" className={ghostButton} onClick={() => setConfirmRestart(true)}>
              Restart from beginning
            </button>
          )}
          <button type="button" className={ghostButton} onClick={() => act.mutate("reject")}>
            Reject
          </button>
          <button type="button" className={dangerButton} onClick={() => act.mutate("stop")}>
            Stop
          </button>
          {pr && (
            <a href={pr.url} target="_blank" rel="noreferrer">
              Open PR
            </a>
          )}
          {data.sessionId && <a href={`openchamber://session/${encodeURIComponent(data.sessionId)}`}>Open in OpenChamber</a>}
        </div>
        {needsGuidance && (
          <form
            className="my-3.5 flex flex-col gap-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              if (guidance.trim()) resume.mutate(guidance);
            }}
          >
            <textarea
              className={`${field} w-full resize-y`}
              value={guidance}
              onChange={(e) => setGuidance(e.target.value)}
              placeholder="Guidance for the agent"
              aria-label="Guidance for the agent"
              rows={3}
            />
            <button type="submit" className={primaryButton} disabled={resume.isPending}>
              Resume
            </button>
            {resume.error && <span className={reason}>{resume.error.message}</span>}
          </form>
        )}
        <Collapsible title="Details">
          <DetailLinks facts={data.facts} />
          <div className="border border-line bg-bg px-4 py-3">
            <Markdown text={data.prompt} />
          </div>
        </Collapsible>
        <LivePanel key={`live-${data.id}`} questId={data.id} running={data.activity === "active"} />
        <TranscriptPanel key={`transcript-${data.id}`} questId={data.id} />
        <form
          className="my-3 flex gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (text.trim()) steer.mutate(text);
          }}
        >
          <input
            className={`${field} flex-1`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Steer the agent"
            aria-label="Steer the agent"
          />
          <button type="submit" className={primaryButton}>
            Send
          </button>
        </form>
        <PlanPanel data={data} />
        <Costs data={data} />
        <FactsPanel questId={data.id} facts={data.facts} />
        <Collapsible title="Events">
          <EventsTable events={data.events} />
        </Collapsible>
        {confirmRestart && (
          <ConfirmDialog
            title="Restart from the beginning?"
            confirmLabel="Restart"
            danger
            disabled={restart.isPending}
            onConfirm={() => restart.mutate()}
            onCancel={() => setConfirmRestart(false)}
          >
            <p className="text-sm text-muted">Every step runs again. Re-arise continues from the step that failed instead.</p>
          </ConfirmDialog>
        )}
      </div>
    </aside>
  );
}

function DetailLinks({ facts }: { facts: Record<string, unknown> }) {
  const links = factLinks(facts);
  if (links.length === 0) return null;
  return (
    <ul aria-label="Links" className="m-0 mb-2 flex list-none flex-wrap gap-2 p-0">
      {links.map((l) => (
        <li key={l.key}>
          <a
            href={l.href}
            target="_blank"
            rel="noreferrer noopener"
            title={l.href}
            className="inline-flex min-h-8 items-center gap-1.5 border border-edge bg-panel px-2.5 text-sm text-accent hover:text-accent-hi"
          >
            {l.label}
            <span aria-hidden="true">↗</span>
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function Costs({ data }: { data: QuestDetail }) {
  if (!data.costs.length) return null;
  return (
    <Collapsible title="Costs">
      <div className={tableBox}>
        <table className={table}>
          <thead>
            <tr>
              <th className={th}>Agent</th>
              <th className={`${th} text-right`}>Runs</th>
              <th className={`${th} text-right`}>Tokens</th>
              <th className={`${th} text-right`}>Cost</th>
            </tr>
          </thead>
          <tbody>
            {data.costs.map((c) => (
              <tr key={c.agent}>
                <td className={td}>{c.agent}</td>
                <td className={`${td} text-right font-mono`}>{c.runs}</td>
                <td className={`${td} text-right font-mono`}>{c.tokens}</td>
                <td className={`${td} text-right font-mono`}>${c.usd.toFixed(3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Collapsible>
  );
}
