import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type TranscriptEntry, type TranscriptSession } from "./api";
import { formatDateTime } from "./time";
import { isTruncated, sessionLabel, statusMark } from "./transcript";
import {
  ghostButton,
  sectionTitle,
  toolStatusTone,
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

function Entry({ entry }: { entry: TranscriptEntry }) {
  const tone = `${transcriptEntry} ${transcriptEntryTone[entry.kind]}`;
  switch (entry.kind) {
    case "text":
      return (
        <div className={tone}>
          <pre className={transcriptPre}>{entry.text}</pre>
          <Truncated entry={entry} />
        </div>
      );
    case "reasoning":
      return (
        <details className={tone}>
          <summary className={transcriptSummary}>reasoning</summary>
          <pre className={transcriptPre}>{entry.text}</pre>
          <Truncated entry={entry} />
        </details>
      );
    case "prompt":
      return (
        <details className={tone}>
          <summary className={transcriptSummary}>prompt</summary>
          <pre className={`${transcriptPre} text-muted`}>{entry.text}</pre>
          <Truncated entry={entry} />
        </details>
      );
    case "tool": {
      const status = toolStatusTone[entry.status];
      return (
        <details className={tone}>
          <summary className={`${transcriptSummary} flex items-baseline gap-2`}>
            <span className="border border-ok/40 px-1 text-3xs text-ok uppercase">tool</span>
            <span className={status.name}>{entry.name}</span>
            <span className="min-w-0 flex-1 truncate text-muted">{entry.summary}</span>
            <span className={status.mark}>{statusMark(entry.status)}</span>
          </summary>
          <div className={transcriptIoLabel}>Input</div>
          <pre className={transcriptToolPre}>{entry.input}</pre>
          <div className={transcriptIoLabel}>Output</div>
          <pre className={transcriptToolPre}>{entry.output}</pre>
          <Truncated entry={entry} />
        </details>
      );
    }
    case "error":
      return (
        <div className={tone}>
          <pre className={transcriptPre}>{entry.text}</pre>
        </div>
      );
  }
}

export function TranscriptSessionView({ session }: { session: TranscriptSession }) {
  return (
    <details className="not-first:mt-2 not-first:border-t not-first:border-line not-first:pt-1" open>
      <summary className="cursor-pointer py-1 text-accent">{sessionLabel(session, formatTime)}</summary>
      {session.entries.length === 0 && <div className={transcriptEmpty}>No entries</div>}
      {session.entries.map((e, i) => (
        <Entry key={`${session.sessionId}-${String(e.ts)}-${String(i)}`} entry={e} />
      ))}
    </details>
  );
}

function Body({ sessions }: { sessions: TranscriptSession[] }) {
  if (sessions.length === 0) return <div className={transcriptEmpty}>No transcript recorded</div>;
  return (
    <div className={transcriptBox}>
      {sessions.map((s) => (
        <TranscriptSessionView key={s.sessionId} session={s} />
      ))}
    </div>
  );
}

export function TranscriptPanel({ questId }: { questId: string }) {
  const [open, setOpen] = useState(false);
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["transcript", questId],
    queryFn: () => api.transcript(questId),
    enabled: open,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
  return (
    <>
      <h3 className={`${sectionTitle} flex items-center justify-between`}>
        <span>Transcript</span>
        <span className="flex gap-1.5 tracking-normal normal-case">
          {open && (
            <button type="button" className={ghostButton} disabled={isFetching} onClick={() => void refetch()}>
              Refresh
            </button>
          )}
          <button type="button" className={ghostButton} onClick={() => setOpen((v) => !v)}>
            {open ? "Hide" : "Show"}
          </button>
        </span>
      </h3>
      {open && error && <div className="py-1.5 text-bad">{error.message}</div>}
      {open && !error && !data && <div className={transcriptEmpty}>Loading transcript...</div>}
      {open && !error && data && <Body sessions={data.sessions} />}
    </>
  );
}
