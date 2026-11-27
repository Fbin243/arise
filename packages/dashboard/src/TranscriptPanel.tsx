import { useEffect, useState } from "react";
import { ExpandableText } from "./components/ExpandableText";
import { ActionLabel } from "./components/Icon";
import { useQuery } from "@tanstack/react-query";
import { api, type TranscriptEntry, type TranscriptSession } from "./api";
import { Collapsible } from "./components/Collapsible";
import { RuntimeQuestions } from "./RuntimeQuestions";
import { formatDateTime } from "./time";
import { isTruncated, sessionLabel, statusMark, toolCategory } from "./transcript";
import {
  ghostButton,
  toolNameTone,
  toolStatusTone,
  transcriptBadge,
  transcriptBox,
  transcriptEmpty,
  transcriptEntry,
  transcriptEntryTone,
  transcriptIoLabel,
  transcriptPre,
  transcriptSummary,
  transcriptToolPre,
} from "./ui";

function formatTime(ms: number): string {
  return formatDateTime(ms);
}

function Truncated({ entry }: { entry: TranscriptEntry }) {
  if (!isTruncated(entry)) return null;
  return <div className="text-3xs text-warn">truncated</div>;
}

function EntryContent({ entry }: { entry: TranscriptEntry }) {
  const tone = `${transcriptEntry} ${transcriptEntryTone[entry.kind]}`;
  switch (entry.kind) {
    case "text":
      return (
        <div className={tone}>
          <pre className={transcriptPre}><ExpandableText text={entry.text} /></pre>
          <Truncated entry={entry} />
        </div>
      );
    case "reasoning":
      return null;
    case "prompt":
      return (
        <details className={tone}>
          <summary className={transcriptSummary}>
            <span className={transcriptBadge.prompt}>prompt</span>
          </summary>
          <pre className={`${transcriptPre} text-muted`}><ExpandableText text={entry.text} /></pre>
          <Truncated entry={entry} />
        </details>
      );
    case "tool": {
      const status = toolStatusTone[entry.status];
      const category = toolCategory(entry.name);
      return (
        <details className={tone}>
          <summary className={`${transcriptSummary} flex items-baseline gap-2`}>
            <span className={transcriptBadge[category]}>{category}</span>
            <span className={entry.status === "error" ? status.name : toolNameTone[category]}>{entry.name}</span>
            <span className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere text-muted"><ExpandableText text={entry.summary} /></span>
            <span className={status.mark}>{statusMark(entry.status)}</span>
          </summary>
          <div className={transcriptIoLabel}>Input</div>
          <pre className={transcriptToolPre}><ExpandableText text={entry.input} /></pre>
          <div className={transcriptIoLabel}>Output</div>
          <pre className={transcriptToolPre}><ExpandableText text={entry.output} /></pre>
          <Truncated entry={entry} />
        </details>
      );
    }
    case "error":
      return (
        <div className={tone}>
          <pre className={transcriptPre}><ExpandableText text={entry.text} /></pre>
        </div>
      );
  }
}

function Entry({ entry }: { entry: TranscriptEntry }) {
  if (entry.kind === "reasoning") return null;
  return (
    <div className="mb-1 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-2">
      <time dateTime={new Date(entry.ts).toISOString()} className="pt-1 font-mono text-3xs whitespace-nowrap text-dim">
        {formatTime(entry.ts)}
      </time>
      <EntryContent entry={entry} />
    </div>
  );
}

export function TranscriptSessionView({ session, active = false }: { session: TranscriptSession; active?: boolean }) {
  const [open, setOpen] = useState(active);
  useEffect(() => setOpen(active), [active]);
  const entries = session.entries.filter((entry) => entry.kind !== "reasoning");
  const recent = entries.slice(-3);
  const older = entries.slice(0, -3);
  return (
    <details className="not-first:mt-2 not-first:border-t not-first:border-line not-first:pt-1" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer truncate whitespace-nowrap py-1 text-accent" title={sessionLabel(session, formatTime)}>{sessionLabel(session, formatTime)}</summary>
      <div className="pb-1 font-mono text-xs break-all text-dim select-all">session {session.sessionId}</div>
      {entries.length === 0 && <div className={transcriptEmpty}>No entries</div>}
      {older.length > 0 && <details className="mb-2">
        <summary className={transcriptSummary}>Earlier logs ({older.length})</summary>
        {older.map((e, i) => <Entry key={`${String(e.ts)}-${String(i)}`} entry={e} />)}
      </details>}
      {recent.map((e, i) => <Entry key={`${String(e.ts)}-${String(older.length + i)}`} entry={e} />)}
    </details>
  );
}

function Body({ questId, sessions, activeSessionId }: { questId: string; sessions: TranscriptSession[]; activeSessionId?: string | null }) {
  if (sessions.length === 0) return <div className={transcriptEmpty}>Waiting for logs…</div>;
  return (
    <div className={transcriptBox}>
      {[...sessions].sort((a, b) => a.created - b.created).map((s) => (
        <div key={s.sessionId}>
          <RuntimeQuestions questId={questId} sessionId={s.sessionId} />
          <TranscriptSessionView session={s} active={s.sessionId === activeSessionId} />
        </div>
      ))}
    </div>
  );
}

export function TranscriptPanel({ questId, running = false, activeSessionId }: { questId: string; running?: boolean; activeSessionId?: string | null }) {
  const [open, setOpen] = useState(true);
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["transcript", questId],
    queryFn: () => api.transcript(questId),
    enabled: open,
    staleTime: 2000,
    refetchInterval: open ? 2000 : false,
    refetchOnWindowFocus: true,
  });
  return (
    <Collapsible
      title={running ? "Logs · live" : "Logs"}
      open={open}
      onToggle={setOpen}
      actions={
        open && (
          <button type="button" className={ghostButton} disabled={isFetching} onClick={() => void refetch()}>
            <ActionLabel icon="refresh" label="Refresh" />
          </button>
        )
      }
    >
      {error && <div className="py-1.5 text-bad">{error.message}</div>}
      {!data && !error && <div className={transcriptEmpty}>Loading logs…</div>}
      {data && <Body questId={questId} sessions={data.sessions} activeSessionId={running ? activeSessionId : null} />}
    </Collapsible>
  );
}
