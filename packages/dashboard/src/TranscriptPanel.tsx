import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type TranscriptEntry, type TranscriptSession } from "./api";
import { isTruncated, sessionLabel, statusMark } from "./transcript";

function formatTime(ms: number): string {
  return new Date(ms).toLocaleString();
}

function Truncated({ entry }: { entry: TranscriptEntry }) {
  if (!isTruncated(entry)) return null;
  return <div className="transcript-truncated">truncated</div>;
}

function Entry({ entry }: { entry: TranscriptEntry }) {
  switch (entry.kind) {
    case "text":
      return (
        <div className="transcript-entry transcript-text">
          <pre>{entry.text}</pre>
          <Truncated entry={entry} />
        </div>
      );
    case "reasoning":
      return (
        <details className="transcript-entry transcript-reasoning">
          <summary>reasoning</summary>
          <pre>{entry.text}</pre>
          <Truncated entry={entry} />
        </details>
      );
    case "prompt":
      return (
        <details className="transcript-entry transcript-prompt">
          <summary>prompt</summary>
          <pre>{entry.text}</pre>
          <Truncated entry={entry} />
        </details>
      );
    case "tool":
      return (
        <details className={`transcript-entry transcript-tool transcript-tool-${entry.status}`}>
          <summary>
            <span className="transcript-badge">tool</span>
            <span className="transcript-tool-name">{entry.name}</span>
            <span className="transcript-tool-summary">{entry.summary}</span>
            <span className="transcript-status">{statusMark(entry.status)}</span>
          </summary>
          <div className="transcript-io-label">Input</div>
          <pre>{entry.input}</pre>
          <div className="transcript-io-label">Output</div>
          <pre>{entry.output}</pre>
          <Truncated entry={entry} />
        </details>
      );
    case "error":
      return (
        <div className="transcript-entry transcript-error">
          <pre>{entry.text}</pre>
        </div>
      );
  }
}

function Session({ session }: { session: TranscriptSession }) {
  return (
    <details className="transcript-session" open>
      <summary>{sessionLabel(session, formatTime)}</summary>
      {session.entries.length === 0 && <div className="transcript-empty">No entries</div>}
      {session.entries.map((e, i) => (
        <Entry key={`${session.sessionId}-${String(e.ts)}-${String(i)}`} entry={e} />
      ))}
    </details>
  );
}

function Body({ sessions }: { sessions: TranscriptSession[] }) {
  if (sessions.length === 0) return <div className="transcript-empty">No transcript recorded</div>;
  return (
    <div className="transcript">
      {sessions.map((s) => (
        <Session key={s.sessionId} session={s} />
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
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  return (
    <>
      <h3 className="section transcript-head">
        <span>Transcript</span>
        <span className="transcript-actions">
          {open && (
            <button className="ghost" disabled={isFetching} onClick={() => void refetch()}>
              Refresh
            </button>
          )}
          <button className="ghost" onClick={() => setOpen((v) => !v)}>
            {open ? "Hide" : "Show"}
          </button>
        </span>
      </h3>
      {open && error && <div className="transcript-error-msg">{error.message}</div>}
      {open && !error && !data && <div className="transcript-empty">Loading transcript...</div>}
      {open && !error && data && <Body sessions={data.sessions} />}
    </>
  );
}
