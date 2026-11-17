import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type QuestDetail } from "../api";
import { formatDuration, toneOf } from "../lanes";
import { LivePanel } from "../LivePanel";
import { TranscriptPanel } from "../TranscriptPanel";
import { PlanPanel } from "../PlanPanel";
import { StepsTimeline } from "./StepsTimeline";
import { Stepper, useNow } from "./QuestBoard";
import {
  actions,
  button,
  dangerButton,
  field,
  ghostButton,
  muted,
  panel,
  panelHeader,
  panelTitle,
  pill,
  primaryButton,
  reason,
  sectionTitle,
  statusLabel,
  timelineDot,
} from "../ui";

function Timeline({ data }: { data: QuestDetail }) {
  return (
    <ol className="m-0 list-none p-0">
      {data.events.map((e, i) => {
        const prev = i > 0 ? data.events.at(i - 1) : undefined;
        return (
          <li
            key={e.id}
            className={`relative ml-1 border-l-2 border-line pb-3.5 pl-4.5 before:absolute before:top-1 before:-left-1.5 before:size-2.5 before:rounded-full before:border-2 before:border-bg-2 ${timelineDot[toneOf(e.kind)]}`}
          >
            <div className="flex items-baseline gap-2.5 text-md">
              <b>{e.kind}</b>
              <time className="text-2xs text-muted">{new Date(e.ts).toLocaleTimeString()}</time>
              {prev && <span className="text-2xs text-muted opacity-60">+{formatDuration(e.ts - prev.ts)}</span>}
            </div>
            {e.detail !== "" && (
              <pre className="mt-1.5 max-h-40 overflow-auto rounded-lg border border-line bg-panel px-2.5 py-2 text-xs whitespace-pre-wrap wrap-anywhere text-code">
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
  const resume = useMutation({
    mutationFn: (t: string) => api.resumeQuest(id, t),
    onSuccess: () => {
      setGuidance("");
      void qc.invalidateQueries();
    },
  });
  if (!data) return <aside className={panel}>Loading…</aside>;
  const awaitingApproval = data.status === "awaiting_approval";
  const blocked = data.lane === "needs_you" && data.planState !== "asking" && data.planState !== "approval" && !awaitingApproval;
  const needsGuidance = blocked && !data.pr;
  const canApprove = data.lane === "needs_you" && (data.pr !== null || data.planState === "approval" || awaitingApproval);
  return (
    <aside className={panel}>
      <header className={panelHeader}>
        <div>
          <span className={pill(data.status)}>{statusLabel(data.status)}</span>
          <h2 className={panelTitle}>{data.title}</h2>
        </div>
        <button type="button" className={ghostButton} onClick={onClose} aria-label="Close">
          ✕
        </button>
      </header>
      <Stepper stage={data.stage} />
      <p className={`mt-1 mb-2 flex flex-wrap gap-3.5 text-sm ${muted}`}>
        <span className="font-mono">{data.branch}</span>
        <span>${data.costUsd.toFixed(2)}</span>
        {data.startedAt !== null && <span>{formatDuration((data.stage === "done" ? data.updatedAt : now) - data.startedAt)}</span>}
      </p>
      {data.needsHumanReason && <p className={`${reason} mb-3`}>{data.needsHumanReason}</p>}
      <div className={actions}>
        {canApprove && (
          <button type="button" className={primaryButton} onClick={() => act.mutate("approve")}>
            {data.planState === "approval" ? "Approve plan" : "Approve"}
          </button>
        )}
        {blocked && (
          <button type="button" className={button} onClick={() => act.mutate("retry")}>
            Re-arise
          </button>
        )}
        <button type="button" className={dangerButton} onClick={() => act.mutate("reject")}>
          Reject
        </button>
        <button type="button" className={dangerButton} onClick={() => act.mutate("stop")}>
          Stop
        </button>
        {data.pr && (
          <a href={data.pr.url} target="_blank" rel="noreferrer">
            Open PR
          </a>
        )}
        {data.worktree && <a href={`opencode://open?directory=${encodeURIComponent(data.worktree)}`}>Open in OpenCode</a>}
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
            placeholder="Guidance for the agent…"
            rows={3}
          />
          <button type="submit" className={primaryButton} disabled={resume.isPending}>
            Resume
          </button>
          {resume.error && <span className={reason}>{resume.error.message}</span>}
        </form>
      )}
      <LivePanel key={data.id} questId={data.id} running={data.activity === "active"} />
      <TranscriptPanel key={data.id} questId={data.id} />
      <PlanPanel data={data} />
      <Costs data={data} />
      <StepsTimeline steps={data.steps} />
      <h3 className={sectionTitle}>Events</h3>
      <Timeline data={data} />
      <form
        className="sticky -bottom-5 -mx-5 mt-4 -mb-5 flex gap-2 border-t border-line bg-bg-2 px-5 py-3"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (text.trim()) steer.mutate(text);
        }}
      >
        <input className={`${field} flex-1`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Steer the agent…" />
        <button type="submit" className={primaryButton}>
          Send
        </button>
      </form>
    </aside>
  );
}

const cell = "border-b border-line px-2.5 py-1.75 text-left";

function Costs({ data }: { data: QuestDetail }) {
  if (!data.costs.length) return null;
  return (
    <table className="my-2 w-full border-collapse overflow-hidden rounded-card bg-panel text-md">
      <thead>
        <tr>
          <th className={`${cell} text-xs font-medium text-muted`}>Agent</th>
          <th className={`${cell} text-xs font-medium text-muted`}>Runs</th>
          <th className={`${cell} text-xs font-medium text-muted`}>Tokens</th>
          <th className={`${cell} text-xs font-medium text-muted`}>Cost</th>
        </tr>
      </thead>
      <tbody>
        {data.costs.map((c) => (
          <tr key={c.agent}>
            <td className={cell}>{c.agent}</td>
            <td className={cell}>{c.runs}</td>
            <td className={cell}>{c.tokens}</td>
            <td className={cell}>${c.usd.toFixed(3)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
