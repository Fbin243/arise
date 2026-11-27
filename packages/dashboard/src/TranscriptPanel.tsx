import { useState } from "react";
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
        <details className={tone} open>
          <summary className={transcriptSummary}>
            <span className={transcriptBadge.thought}>thought</span>
          </summary>
          <pre className={transcriptPre}>{entry.text}</pre>
          <Truncated entry={entry} />
        </details>
      );
    case "prompt":
      return (
        <details className={tone}>
          <summary className={transcriptSummary}>
            <span className={transcriptBadge.prompt}>prompt</span>
          </summary>
          <pre className={`${transcriptPre} text-muted`}>{entry.text}</pre>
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
      <div className="pb-1 font-mono text-xs break-all text-dim select-all">session {session.sessionId}</div>
      {session.entries.length === 0 && <div className={transcriptEmpty}>No entries</div>}
      {session.entries.map((e, i) => (
        <Entry key={`${session.sessionId}-${String(e.ts)}-${String(i)}`} entry={e} />
      ))}
    </details>
  );
}

function Body({ questId, sessions }: { questId: string; sessions: TranscriptSession[] }) {
  if (sessions.length === 0) return <div className={transcriptEmpty}>No transcript recorded</div>;
  return (
    <div className={transcriptBox}>
      {sessions.map((s) => (
        <div key={s.sessionId}>
          <RuntimeQuestions questId={questId} sessionId={s.sessionId} />
          <TranscriptSessionView session={s} />
        </div>
      ))}
    </div>
  );
}

export function TranscriptPanel({ questId }: { questId: string }) {
  const [open, setOpen] = useState(true);
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["transcript", questId],
    queryFn: () => api.transcript(questId),
    enabled: open,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
  return (
    <Collapsible
      title="Transcript"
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
      {!error && !data && <div className={transcriptEmpty}>Loading transcript...</div>}
      {!error && data && <Body questId={questId} sessions={data.sessions} />}
    </Collapsible>
  );
}
