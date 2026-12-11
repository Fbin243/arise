import { IconButton } from "./components/IconButton";
import { memo, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { type TranscriptEntry, type TranscriptSession } from "./api";
import { transcriptReader } from "./transcript-query";
import { transcriptDocuments } from "./transcript-documents";
import { useFindDocuments } from "./page-find-index";
import { Collapsible } from "./components/Collapsible";
import { LoadingIndicator } from "./components/EmptyState";
import { RunningIndicator } from "./components/RunningIndicator";
import { DeferredDetails } from "./components/DeferredDetails";
import { TranscriptNavigation, TranscriptViewport } from "./TranscriptViewport";
import { formatDateTime } from "./time";
import { activeTranscriptTurns, sessionLabel, transcriptTurns, type RunningTranscriptAgent, type TranscriptTurn } from "./transcript";
import { backgroundJobs } from "./transcript-background";
import { BackgroundJobs, Entry } from "./TranscriptEntryView";
import { groupLabel, TurnHeader } from "./TranscriptTurnHeader";
import { ghostButton, transcriptBox, transcriptChip, transcriptEmpty, transcriptSummary } from "./ui";

const formatTime = formatDateTime;

function entryText(entry: TranscriptEntry): string {
  if (entry.kind === "tool") return `${entry.name}\n${entry.summary}\n${entry.input}\n${entry.output}`;
  return entry.text;
}

interface Row {
  entry: TranscriptEntry;
  index: number;
  identity: string;
}

interface RowView {
  active: boolean;
  retainOnInactive: boolean;
  indexed: boolean;
  selected: number | null;
  revision: number;
  anchor: string | undefined;
  kept: ReadonlySet<string>;
  keep: (identity: string, open: boolean) => void;
}

function transcriptRows(entries: TranscriptEntry[]): Row[] {
  const counts = new Map<string, number>();
  return entries.map((entry, index) => {
    const base = `${entry.ts}:${entry.kind}`;
    const occurrence = counts.get(base) ?? 0;
    counts.set(base, occurrence + 1);
    return { entry, index, identity: `${base}:${occurrence}` };
  });
}

function renderRow(row: Row, view: RowView) {
  return <Entry key={row.identity} {...row} active={view.active} indexed={view.indexed} selected={view.selected === row.index ? view.revision : 0} onUserToggle={(open) => view.keep(row.identity, open)} />;
}

function History({ rows, running, view, newer }: { rows: Row[]; running: Row[]; view: RowView; newer: boolean }) {
  const navigation = useContext(TranscriptNavigation);
  const [limit, setLimit] = useState(25);
  const selected = view.selected === null ? -1 : rows.findIndex((row) => row.index === view.selected);
  const start = selected === -1 ? Math.max(0, newer ? 0 : rows.length - limit) : Math.max(0, selected - Math.floor(limit / 2));
  const end = selected === -1 ? Math.min(rows.length, start + limit) : Math.min(rows.length, selected + Math.floor(limit / 2) + 1);
  const visible = new Map(rows.slice(start, end).map((row) => [row.index, row]));
  for (const row of running) visible.set(row.index, row);
  const anchor = view.anchor ? rows.find((row) => row.identity === view.anchor) : undefined;
  if (anchor) visible.set(anchor.index, anchor);
  const ordered = [...visible.values()].sort((a, b) => a.index - b.index);
  return <>{ordered.map((row) => renderRow(row, view))}{ordered.length < rows.length && <button type="button" className={ghostButton} onClick={() => { navigation?.pause(); setLimit((value) => value + 25); }}>Show more {newer ? "recent" : "earlier"} logs ({rows.length - ordered.length})</button>}</>;
}

function HistoryDetails({ rows, view, newer = false }: { rows: Row[]; view: RowView; newer?: boolean }) {
  const navigation = useContext(TranscriptNavigation);
  const text = useMemo(() => rows.map(({ entry }) => entryText(entry)).join("\n"), [rows]);
  const running = useMemo(() => view.active ? rows.filter(({ entry }) => entry.kind === "tool" && entry.status === "running") : [], [rows, view.active]);
  if (rows.length === 0) return null;
  const selected = view.selected !== null && rows.some((row) => row.index === view.selected);
  return (
    <DeferredDetails className="mb-2" indexed={view.indexed} forceOpen={selected ? view.revision : 0} text={text} active={running.length > 0} retainOnInactive={view.retainOnInactive} summary={
      <summary data-transcript-anchor={newer ? "newer" : "older"} className={transcriptSummary} onClick={() => navigation?.pause()}>{newer ? "Newer logs" : "Earlier logs"} ({rows.length})</summary>
    }>
      <History rows={rows} running={running} view={view} newer={newer} />
    </DeferredDetails>
  );
}

function olderRows(rows: Row[], active: boolean) {
  const byIdentity = new Map<string, Row>();
  const positions = new Map<number, number>();
  const running: Row[] = [];
  for (const [position, row] of rows.entries()) {
    byIdentity.set(row.identity, row);
    positions.set(row.index, position);
    if (active && row.entry.kind === "tool" && row.entry.status === "running") running.push(row);
  }
  return { byIdentity, positions, running };
}

function GroupedRows({ older, recent, view }: { older: Row[]; recent: Row[]; view: RowView }) {
  const navigation = useContext(TranscriptNavigation);
  const [revealed, setRevealed] = useState<string[]>([]);
  const { active } = view;
  const { byIdentity, positions, running } = useMemo(() => olderRows(older, active), [older, active]);
  const selected = view.selected === null ? undefined : positions.get(view.selected);
  const search = selected === undefined ? [] : older.slice(Math.max(0, selected - 12), selected + 13);
  const visible = new Set([...running, ...search]);
  for (const identity of [...revealed, ...view.kept, view.anchor]) {
    const row = identity === undefined ? undefined : byIdentity.get(identity);
    if (row) visible.add(row);
  }
  const hidden = older.length - visible.size;
  const ordered = [...visible, ...recent].sort((a, b) => a.index - b.index);
  return (
    <>
      {hidden > 0 && <button type="button" className={ghostButton} onClick={(event) => {
        const batch: string[] = [];
        for (let index = older.length - 1; index >= 0 && batch.length < 25; index--) {
          const row = older[index];
          if (row && !visible.has(row)) batch.push(row.identity);
        }
        const first = batch.at(-1);
        if (!first) return;
        navigation?.revealOlder(event.currentTarget, first);
        setRevealed((previous) => [...previous, ...batch]);
      }}>Show more logs ({hidden})</button>}
      {ordered.map((row) => renderRow(row, view))}
    </>
  );
}

function pausedWindow(rows: Row[], previous: Row[]) {
  const first = previous[0];
  if (!first) return { older: [], recent: [], newer: rows };
  const kept = new Set(previous.map((row) => row.identity));
  const start = rows[first.index]?.identity === first.identity ? first.index : rows.findIndex((row) => kept.has(row.identity));
  const split = start < 0 ? first.index : start;
  const tail = rows.slice(split);
  return {
    older: rows.slice(0, split),
    recent: tail.filter((row) => kept.has(row.identity)),
    newer: tail.filter((row) => !kept.has(row.identity)),
  };
}

const windowSize = 25;
const windowSlack = 25;

function followingStart(length: number, previous: number | null) {
  if (previous === null || previous > length || length - previous > windowSize + windowSlack) return Math.max(0, length - windowSize);
  return previous;
}

function useTranscriptWindow(rows: Row[], following: boolean) {
  const previous = useRef<Row[]>([]);
  const start = useRef<number | null>(null);
  const window = useMemo(() => {
    if (!following && previous.current.length > 0) return pausedWindow(rows, previous.current);
    const first = followingStart(rows.length, start.current);
    return { older: rows.slice(0, first), recent: rows.slice(first), newer: [] };
  }, [rows, following]);
  useLayoutEffect(() => {
    if (!following && previous.current.length > 0) return;
    previous.current = window.recent;
    start.current = window.older.length;
  }, [following, window]);
  return window;
}

function ignoreReading() {
  return () => undefined;
}

function useTurnRetention(active: boolean, turn: string | undefined) {
  const navigation = useContext(TranscriptNavigation);
  const following = navigation?.following ?? true;
  const wasActive = useRef(active && following);
  useLayoutEffect(() => {
    if (following) wasActive.current = active;
  }, [active, following]);
  const subscribe = navigation?.subscribeReading ?? ignoreReading;
  const reading = useSyncExternalStore(subscribe, () => navigation?.isReading(turn) ?? false);
  return !following && (wasActive.current || reading);
}

function useKeptRows(): [ReadonlySet<string>, (identity: string, open: boolean) => void] {
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set());
  const keep = useCallback((identity: string, open: boolean) => setKept((previous) => {
    if (previous.has(identity) === open) return previous;
    const next = new Set(previous);
    if (open) next.add(identity);
    else next.delete(identity);
    return next;
  }), []);
  return [kept, keep];
}

interface SessionProps {
  heading?: ReactNode;
  headingKey?: string;
  expanded?: boolean;
  onExpand?: (id: string) => void;
  session: TranscriptSession;
  active?: boolean;
  turn?: TranscriptTurn & { order: number };
  isTail?: boolean;
}

function sameSessionView(previous: SessionProps, next: SessionProps): boolean {
  const a = previous.turn?.entries ?? previous.session.entries;
  const b = next.turn?.entries ?? next.session.entries;
  return previous.active === next.active
    && previous.expanded === next.expanded && previous.onExpand === next.onExpand
    && previous.headingKey === next.headingKey
    && (next.headingKey !== undefined || previous.heading === next.heading)
    && previous.isTail === next.isTail
    && previous.session.sessionId === next.session.sessionId && previous.session.agent === next.session.agent
    && previous.session.title === next.session.title && previous.session.created === next.session.created
    && previous.turn?.order === next.turn?.order && previous.turn?.started === next.turn?.started
    && previous.turn?.sessionNumber === next.turn?.sessionNumber && previous.turn?.turnNumber === next.turn?.turnNumber
    && a.length === b.length && a.every((entry, index) => entry === b[index]);
}

export const TranscriptSessionView = memo(function TranscriptSessionView({ session, active = false, turn, isTail, heading, expanded = true, onExpand }: SessionProps) {
  const root = useRef<HTMLDetailsElement>(null);
  const section = useRef<HTMLElement>(null);
  const navigation = useContext(TranscriptNavigation);
  const retainForReading = useTurnRetention(active, turn?.id);
  const revealRevision = isTail && navigation?.following ? navigation.tailRevealRevision : 0;
  const [selection, setSelection] = useState<{ index: number; revision: number } | null>(null);
  const [kept, keep] = useKeptRows();
  const selected = selection?.index ?? null;
  const revision = selection?.revision ?? 0;
  const entries = turn?.entries ?? session.entries;
  const rows = useMemo(() => transcriptRows(entries), [entries]);
  const { older, recent, newer } = useTranscriptWindow(rows, navigation?.following ?? true);
  const documents = useMemo(() => transcriptDocuments(entries), [entries]);
  const indexed = useFindDocuments(heading ? section : root, documents, (key) => {
    navigation?.pause("find");
    if (turn) onExpand?.(turn.id);
    setSelection((previous) => ({ index: Number(key.split(":")[0]), revision: (previous?.revision ?? 0) + 1 }));
  });
  const text = useMemo(() => entries.map(entryText).join("\n"), [entries]);
  const label = sessionLabel(session, formatTime);
  const tooltip = turn ? groupLabel(turn, session.sessionId) : label;
  const view = { active, indexed, selected, revision, retainOnInactive: retainForReading, anchor: navigation?.readingEntry(turn?.id), kept, keep };
  const history = turn ? <GroupedRows older={older} recent={recent} view={view} /> : <><HistoryDetails rows={older.filter((row) => !kept.has(row.identity))} view={view} />{[...older.filter((row) => kept.has(row.identity)), ...recent].map((row) => renderRow(row, view))}</>;
  if (heading) return (
    <section ref={section} className="min-w-0" aria-busy={active || undefined}>
      <div data-transcript-anchor="summary" className="flex min-w-0 items-start gap-2 border-b border-line/60 bg-bg-2 px-3 py-1.5">
        {heading}
        {active && <span data-log-running="" className="shrink-0"><LoadingIndicator label="Running" /></span>}
      </div>
      {expanded && <div className="min-w-0 py-1 pr-3 pl-13">
        {entries.length === 0 && <div className={transcriptEmpty}>{active ? <RunningIndicator /> : "No entries"}</div>}
        {history}
        <HistoryDetails rows={newer} view={view} newer />
      </div>}
    </section>
  );
  return (
    <DeferredDetails detailsRef={root} indexed={indexed} forceOpen={revision} revealRevision={revealRevision} retainOnInactive={retainForReading} pinned={kept.size > 0} className={`group/turn min-w-0 border-l-2 ${active ? "border-accent bg-accent/5" : "border-transparent"}`} active={active} busy={active} text={text} summary={<summary data-transcript-anchor="summary" onClick={() => navigation?.pause()} className="@container sticky top-0 z-10 flex cursor-pointer list-none items-center gap-2 border-b border-line/60 bg-bg-2 px-3 py-1.5 whitespace-nowrap outline-offset-2 hover:bg-bg-3 focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden" title={tooltip}>
        {turn ? <TurnHeader turn={turn} entries={entries} /> : <span className="min-w-0 flex-1 truncate text-accent">{label}</span>}
        {active && <span data-log-running="" className="shrink-0"><LoadingIndicator label="Running" /></span>}
      </summary>}>
      {!turn && <div className="px-3 pb-1 font-mono text-xs break-all text-dim select-all">session {session.sessionId}</div>}
      {entries.length === 0 && <div className={transcriptEmpty}>{active ? <RunningIndicator /> : "No entries"}</div>}
      <div className="py-1">
        {history}
        <HistoryDetails rows={newer} view={view} newer />
      </div>
    </DeferredDetails>
  );
}, sameSessionView);

interface BodyProps {
  turns: readonly TranscriptTurn[];
  activeSessionId?: string | null;
  activeAgents?: readonly RunningTranscriptAgent[];
}

const Body = memo(function Body({ turns, activeSessionId, activeAgents }: BodyProps) {
  const active = useMemo(() => activeTranscriptTurns(turns, activeAgents, activeSessionId), [turns, activeAgents, activeSessionId]);
  const jobs = useMemo(() => backgroundJobs(turns.flatMap((turn) => turn.entries)), [turns]);
  if (turns.length === 0) return <div className={transcriptEmpty}>Waiting for logs…</div>;
  const tail = turns.findLast((turn) => turn.entries.length > 0)?.id;
  return (
    <BackgroundJobs.Provider value={jobs}>
      <div className={transcriptBox}>
        <ol data-transcript-turns="" aria-label="Log turn order" className="m-0 list-none p-0">
          {turns.map((turn, index) => (
            <li key={turn.id} data-transcript-turn={turn.id} data-log-turn={index + 1} data-log-session={turn.session.sessionId} className="min-w-0">
              <TranscriptSessionView session={turn.session} turn={{ ...turn, order: index + 1 }} active={active.has(turn.id)} isTail={turn.id === tail} />
            </li>
          ))}
        </ol>
      </div>
    </BackgroundJobs.Provider>
  );
});

interface PanelProps {
  renderTurns?: (turns: readonly TranscriptTurn[]) => ReactNode;
  summary?: ReactNode;
  questId: string;
  running?: boolean;
  activeSessionId?: string | null;
  activeAgents?: readonly RunningTranscriptAgent[];
  sessionIds?: readonly string[] | null;
}

function runningJobs(turns: readonly TranscriptTurn[]) {
  let count = 0;
  for (const job of backgroundJobs(turns.flatMap((turn) => turn.entries)).values()) if (job.finished === null) count++;
  return count;
}

function PanelTitle({ running, turns }: { running: boolean; turns: readonly TranscriptTurn[] | undefined }) {
  const jobs = useMemo(() => (turns ? runningJobs(turns) : 0), [turns]);
  return (
    <>
      <span>Logs</span>
      {running && <span className={`${transcriptChip} border-ok/40 text-ok normal-case tracking-normal`}>live</span>}
      {turns && turns.length > 0 && <span className="text-3xs font-normal tracking-normal text-dim normal-case">{turns.length} turns</span>}
      {jobs > 0 && <span className={`${transcriptChip} border-warn/50 text-warn normal-case tracking-normal`}>{jobs} background running</span>}
    </>
  );
}

export const TranscriptPanel = memo(function TranscriptPanel({ questId, running = false, activeSessionId, activeAgents, renderTurns, summary, sessionIds = null }: PanelProps) {
  const [open, setOpen] = useState(true);
  const read = useMemo(() => transcriptReader(questId), [questId]);
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["transcript", questId],
    queryFn: read,
    select: (value) => sessionIds === null ? value : { ...value, sessions: value.sessions.filter((session) => sessionIds.includes(session.sessionId)) },
    enabled: open,
    staleTime: 2000,
    refetchInterval: open && running ? 2000 : false,
    refetchOnWindowFocus: true,
  });
  const turns = useMemo(() => (data ? transcriptTurns(data.sessions) : undefined), [data]);
  return (
    <Collapsible
      title={<>{renderTurns && <span>Timeline ·</span>}<PanelTitle running={running} turns={turns} />{summary}</>}
      open={open}
      onToggle={setOpen}
      actions={
        open && (
          <IconButton icon="refresh" label="Refresh" disabled={isFetching} onClick={() => void refetch()} />
        )
      }
    >
      {error && <div className="py-1.5 text-bad">{error.message}</div>}
      <TranscriptViewport key={questId} open={open} live={running}>
        {!turns && !error && <div className={transcriptEmpty}><LoadingIndicator label="Loading logs…" /></div>}
        {renderTurns ? renderTurns(turns ?? []) : turns && <Body turns={turns} activeSessionId={running ? activeSessionId : null} activeAgents={running ? activeAgents : undefined} />}
      </TranscriptViewport>
    </Collapsible>
  );
});
