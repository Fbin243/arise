import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "../components/ExternalLink";
import { api } from "../api";
import type { SessionView } from "../api";
import { Badge } from "../components/Badge";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { Pager, usePaging } from "../components/Pager";
import { formatDuration, timeAgo } from "../lanes";
import { useScope } from "../scope";
import { useDrawerFocus } from "../use-drawer-focus";
import { TranscriptSessionView } from "../TranscriptPanel";
import { field, panel, panelHeader, panelTitle, surface } from "../ui";
import { Drawer } from "../components/Drawer";
import { Presence } from "../components/Presence";
import { Reveal } from "../components/Reveal";
import { CloseButton } from "../components/Page";
import { useDebouncedValue } from "../use-debounced-value";
import { transcriptReader } from "../transcript-query";

function Viewer({ session, onClose }: { session: SessionView; onClose: () => void }) {
  const read = useMemo(() => transcriptReader(session.questId), [session.questId]);
  const { data, error } = useQuery({
    queryKey: ["transcript", session.questId],
    queryFn: read,
    staleTime: 2000,
  });
  const match = data?.sessions.find((s) => s.sessionId === session.sessionId);
  return (
    <Drawer className={panel} label="Transcript viewer" onClose={onClose}>
      <header className={panelHeader}>
        <div className="min-w-0">
          <Badge tone="accent">{session.bot ?? "session"}</Badge>
          <h2 className={panelTitle}>{session.questTitle}</h2>
          <p className="font-mono text-xs break-all text-dim select-all">session {session.sessionId}</p>
          <p className="font-mono text-xs break-all text-dim">
            <span className="select-all">quest {session.questId}</span> <ExternalLink dashboard href={`#/quests/${session.questId}`}>open</ExternalLink>
          </p>
        </div>
        <CloseButton label="Close transcript" onClick={onClose} />
      </header>
      <div className="mt-4">
        {error && <ErrorState message={error.message} />}
        <Reveal loading={!error && !data} fallback={<Skeleton rows={5} />}>
        {data && !match && <EmptyState title="Transcript not available" />}
        {match && <TranscriptSessionView session={match} />}
        </Reveal>
      </div>
    </Drawer>
  );
}

function sessionText(session: SessionView): string {
  return [session.questTitle, session.pipeline, session.step, session.bot, session.model,
    `${session.runs} runs`, `${session.tokens} tok`, `$${session.usd.toFixed(3)}`, formatDuration(session.lastAt - session.firstAt)].join("\n");
}

export function SessionList() {
  const { scope } = useScope();
  const [q, setQ] = useState("");
  const [composing, setComposing] = useState(false);
  const settled = useDebouncedValue(q, 180, !composing);
  const [open, setOpen] = useState<SessionView | null>(null);
  useDrawerFocus(open !== null);
  const query = useQuery({ queryKey: ["sessions", settled, scope.repo], queryFn: ({ signal }) => api.sessions(settled, scope.repo, signal) });
  const now = Date.now();
  const paging = usePaging(query.data ?? [], "Sessions", `${q}|${scope.repo ?? ""}`, sessionText);
  return (
    <>
      <input
        className={`${field} w-full max-w-md`}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        placeholder="Search session, quest, bot, model…"
        aria-label="Search sessions"
      />
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      <Reveal loading={query.isPending} fallback={<Skeleton rows={6} />}>
      {query.data?.length === 0 && <EmptyState title="No sessions" />}
      {query.data && query.data.length > 0 && (
        <ul ref={paging.findRef} className={`${surface} m-0 flex list-none flex-col divide-y divide-line p-0`}>
          {paging.rows.map((s) => (
            <li key={s.sessionId} {...paging.findProps(s)}>
              <button
                type="button"
                data-nav-item={s.sessionId}
                onClick={() => setOpen(s)}
                className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-l-2 border-transparent px-4 py-3 text-left transition-colors duration-150 hover:border-accent hover:bg-panel-2"
              >
                <span className="truncate font-medium" title={s.questTitle}>
                  {s.questTitle}
                </span>
                <span className="font-mono text-xs text-dim">{timeAgo(s.lastAt, now)}</span>
                <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted">
                  <Badge>{s.pipeline}</Badge>
                  {s.step && <Badge tone="info">{s.step}</Badge>}
                  {s.bot && <Badge tone="accent">{s.bot}</Badge>}
                  {s.model && <span className="font-mono wrap-anywhere">{s.model}</span>}
                </span>
                <span className="col-span-2 font-mono text-xs text-muted sm:col-span-1 sm:text-right">
                  {String(s.runs)} runs · {String(s.tokens)} tok · ${s.usd.toFixed(3)} · {formatDuration(s.lastAt - s.firstAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      </Reveal>
      <Pager {...paging.pager} />
      <Presence show={open !== null}>{open && <Viewer session={open} onClose={() => setOpen(null)} />}</Presence>
    </>
  );
}
