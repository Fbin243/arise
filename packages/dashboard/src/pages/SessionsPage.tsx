import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { SessionView } from "../apiTypes";
import { Badge } from "../components/Badge";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { PageTitle } from "../components/Page";
import { formatDuration, timeAgo } from "../lanes";
import { useScope } from "../scope";
import { TranscriptSessionView } from "../TranscriptPanel";
import { field, ghostButton, panel, panelHeader, panelTitle } from "../ui";

function Viewer({ session, onClose }: { session: SessionView; onClose: () => void }) {
  const { data, error } = useQuery({
    queryKey: ["transcript", session.questId],
    queryFn: () => api.transcript(session.questId),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const match = data?.sessions.find((s) => s.sessionId === session.sessionId);
  return (
    <aside className={panel} aria-label="Transcript viewer">
      <header className={panelHeader}>
        <div>
          <Badge tone="accent">{session.bot ?? "session"}</Badge>
          <h2 className={panelTitle}>{session.questTitle}</h2>
          <p className="font-mono text-xs text-muted">{session.sessionId}</p>
        </div>
        <button type="button" className={ghostButton} onClick={onClose} aria-label="Close transcript">
          ✕
        </button>
      </header>
      <div className="mt-4">
        {error && <ErrorState message={error.message} />}
        {!error && !data && <Skeleton rows={5} />}
        {data && !match && <EmptyState title="Transcript not available" hint="The session is no longer present in the OpenCode runtime." />}
        {match && <TranscriptSessionView session={match} />}
      </div>
    </aside>
  );
}

export function SessionsPage() {
  const { scope } = useScope();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<SessionView | null>(null);
  const query = useQuery({ queryKey: ["sessions", q, scope.repo], queryFn: () => api.sessions(q, scope.repo) });
  const now = Date.now();
  return (
    <div>
      <PageTitle title="Sessions" blurb="Every OpenCode session by quest, step and bot." />
      <input
        className={`${field} mb-4 w-full max-w-md`}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search session, quest, bot, model…"
        aria-label="Search sessions"
      />
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      {query.isPending && <Skeleton rows={6} />}
      {query.data?.length === 0 && <EmptyState title="No sessions" hint="Sessions appear once a quest has run an agent step." />}
      {query.data && query.data.length > 0 && (
        <ul className="m-0 flex list-none flex-col divide-y divide-line overflow-hidden rounded-panel border border-line bg-panel p-0">
          {query.data.map((s) => (
            <li key={s.sessionId}>
              <button
                type="button"
                onClick={() => setOpen(s)}
                className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-panel-2"
              >
                <span className="truncate font-semibold">{s.questTitle}</span>
                <span className="text-xs text-muted">{timeAgo(s.lastAt, now)}</span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <Badge>{s.pipeline}</Badge>
                  {s.step && <Badge tone="info">{s.step}</Badge>}
                  {s.bot && <Badge tone="accent">{s.bot}</Badge>}
                  {s.model && <span className="font-mono">{s.model}</span>}
                </span>
                <span className="text-right font-mono text-xs text-muted">
                  {String(s.runs)} runs · {String(s.tokens)} tok · ${s.usd.toFixed(3)} · {formatDuration(s.lastAt - s.firstAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <>
          <button
            type="button"
            aria-label="Close transcript"
            className="fixed inset-0 z-9 cursor-default bg-[rgba(4,5,8,0.55)] backdrop-blur-[2px]"
            onClick={() => setOpen(null)}
          />
          <Viewer session={open} onClose={() => setOpen(null)} />
        </>
      )}
    </div>
  );
}
