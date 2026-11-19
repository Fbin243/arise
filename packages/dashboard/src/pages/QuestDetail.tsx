import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, prOf, type QuestDetail } from "../api";
import { formatDuration, toneOf } from "../lanes";
import { shortTitle } from "../title";
import { formatTime } from "../time";
import { LivePanel } from "../LivePanel";
import { TranscriptPanel } from "../TranscriptPanel";
import { PlanPanel } from "../PlanPanel";
import { CloseButton } from "../components/Page";
import { useNow } from "./QuestBoard";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FactsPanel } from "../components/FactsPanel";
import { Collapsible } from "../components/Collapsible";
import { QuestProgress } from "../components/QuestProgress";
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
  timelineDot,
  timelineItem,
} from "../ui";

function Timeline({ data }: { data: QuestDetail }) {
  return (
    <ol className="m-0 list-none p-0">
      {data.events.map((e, i) => {
        const prev = i > 0 ? data.events.at(i - 1) : undefined;
        return (
          <li key={e.id} className={`${timelineItem} ${timelineDot[toneOf(e.kind)]}`}>
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-md">
              <span className="min-w-0 font-mono font-medium wrap-anywhere">{e.kind}</span>
              <time className="font-mono text-2xs whitespace-nowrap text-muted">{formatTime(e.ts)}</time>
              {prev && <span className="font-mono text-2xs whitespace-nowrap text-dim">+{formatDuration(e.ts - prev.ts)}</span>}
            </div>
            {e.detail !== "" && (
              <pre className="mt-1.5 max-h-40 overflow-auto border border-line bg-bg px-2.5 py-2 text-xs whitespace-pre-wrap wrap-anywhere text-code">
                {e.detail}
              </pre>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [guidance, setGuidance] = useState("");
  const [confirmRestart, setConfirmRestart] = useState(false);
  const now = useNow();
  const { data } = useQuery({ queryKey: ["quest", id], queryFn: () => api.quest(id) });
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
  const resume = useMutation({
    mutationFn: (t: string) => api.resumeQuest(id, t),
    onSuccess: () => {
      setGuidance("");
      void qc.invalidateQueries();
    },
  });
  if (!data)
    return (
      <aside className={panelFull} aria-label="Quest">
        <div className={panelBody}>
          <p className="pt-5 font-mono text-xs text-dim">Loading quest…</p>
        </div>
      </aside>
    );
  const pr = prOf(data);
  const planState = data.plan?.state;
  const awaitingApproval = data.status === "awaiting_approval";
  const blocked = data.lane === "needs_you" && planState !== "asking" && planState !== "approval" && !awaitingApproval;
  const needsGuidance = blocked && pr === null;
  const paused = data.pause !== null && data.pause !== undefined;
  const canApprove = data.lane === "needs_you" && (pr !== null || planState === "approval" || awaitingApproval);
  return (
    <aside className={panelFull} aria-label="Quest">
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
          <span className="min-w-0 wrap-anywhere text-muted">{data.branch}</span>
          <span>${data.costUsd.toFixed(2)}</span>
          {data.startedAt !== null && <span>{formatDuration((data.stage === "done" ? data.updatedAt : now) - data.startedAt)}</span>}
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
          <p className="m-0 max-h-80 overflow-y-auto border border-line bg-bg px-3 py-2.5 text-sm whitespace-pre-wrap wrap-anywhere">
            {data.prompt}
          </p>
        </Collapsible>
        <LivePanel key={`live-${data.id}`} questId={data.id} running={data.activity === "active"} />
        <TranscriptPanel key={`transcript-${data.id}`} questId={data.id} />
        <PlanPanel data={data} />
        <Costs data={data} />
        <FactsPanel questId={data.id} facts={data.facts} />
        <Collapsible title="Events">
          <Timeline data={data} />
        </Collapsible>
        <form
          className="sticky -bottom-5 -mx-5 mt-auto -mb-5 flex gap-2 border-t border-line-2 bg-bg-2 px-5 py-3"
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
