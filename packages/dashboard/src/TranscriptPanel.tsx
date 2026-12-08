import { memo, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ExpandableText } from "./components/ExpandableText";
import { ExpandableMarkdown } from "./components/Markdown";
import { LogBlocks } from "./components/LogBlock";
import { toolBlocks } from "./log-format";
import { ActionLabel } from "./components/Icon";
import { useQuery } from "@tanstack/react-query";
import { type TranscriptEntry, type TranscriptSession } from "./api";
import { transcriptReader } from "./transcript-query";
import { transcriptDocuments } from "./transcript-documents";
import { useFindDocuments } from "./page-find-index";
import { Collapsible } from "./components/Collapsible";
import { LoadingIndicator } from "./components/EmptyState";
import { TypingIndicator } from "./components/TypingIndicator";
import { RuntimeQuestions } from "./RuntimeQuestions";
import { DeferredDetails } from "./components/DeferredDetails";
import { TranscriptNavigation, TranscriptViewport } from "./TranscriptViewport";
import { formatDateTime } from "./time";
import { activeTranscriptTurns, isTruncated, sessionLabel, statusMark, toolCategory, transcriptTurns, type RunningTranscriptAgent, type TranscriptTurn } from "./transcript";
import {
  ghostButton,
  toolStatusTone,
  transcriptBox,
  transcriptEmpty,
  transcriptEntry,
  transcriptPre,
  transcriptRowStyle,
  transcriptSummary,
} from "./ui";

function formatTime(ms: number): string {
  return formatDateTime(ms);
}

function Truncated({ entry }: { entry: TranscriptEntry }) {
  if (!isTruncated(entry)) return null;
  return <div className="text-3xs text-warn">truncated</div>;
}

interface EntryProps {
  entry: TranscriptEntry;
  active: boolean;
  retainOnInactive: boolean;
  index: number;
  indexed: boolean;
  selected: number;
  identity: string;
  onUserToggle?: (open: boolean) => void;
}

function ToolLogs({ entry, index }: { entry: Extract<TranscriptEntry, { kind: "tool" }>; index: number }) {
  const blocks = toolBlocks(entry);
  return <>
    <LogBlocks blocks={blocks.input} label="Input" document={`${index}:input`} />
    <LogBlocks blocks={blocks.output} label="Output" document={`${index}:output`} />
  </>;
}

function ToolContent({ entry, active, retainOnInactive, index, indexed, selected, onUserToggle }: EntryProps & { entry: Extract<TranscriptEntry, { kind: "tool" }> }) {
  const running = active && entry.status === "running";
  const category = toolCategory(entry.name);
  const style = transcriptRowStyle(category, entry.status === "error");
  return (
    <DeferredDetails className={transcriptEntry} active={running} busy={running} retainOnInactive={retainOnInactive} forceOpen={selected} indexed={indexed} onUserToggle={onUserToggle} text={`${entry.input}\n${entry.output}`} summary={<summary className={`${transcriptSummary} flex flex-wrap items-baseline gap-2`}>
        <span className={style.badge}>{category}</span>
        <span data-find-document={`${index}:name`} className={style.title}>{entry.name}</span>
        <span data-find-document={`${index}:summary`} className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere text-muted">{entry.summary.trim() && <ExpandableText text={entry.summary} links />}</span>
        {running ? <TypingIndicator /> : <span className={toolStatusTone[entry.status]}>{statusMark(entry.status)}</span>}
      </summary>}>
      <ToolLogs entry={entry} index={index} />
      <Truncated entry={entry} />
    </DeferredDetails>
  );
}

function EntryContent({ entry, ...props }: EntryProps) {
  if (entry.kind === "tool") return <ToolContent entry={entry} {...props} />;
  const style = transcriptRowStyle(entry.kind, entry.kind === "error");
  const badge = entry.kind === "text" ? null : <span className={style.badge}>{entry.kind}</span>;
  const content = (
    <>
      {entry.kind === "text"
        ? <div data-find-document={`${props.index}:text`}><ExpandableMarkdown text={entry.text} selected={props.selected} /></div>
        : <pre data-find-document={`${props.index}:text`} className={`${transcriptPre} ${style.title}${entry.kind === "reasoning" ? " italic" : ""}`}><ExpandableText text={entry.text} links /></pre>}
      <Truncated entry={entry} />
    </>
  );
  if (entry.kind === "prompt") {
    return (
      <DeferredDetails className={transcriptEntry} indexed={props.indexed} forceOpen={props.selected} onUserToggle={props.onUserToggle} text={entry.text} summary={<summary className={`${transcriptSummary} list-none [&::-webkit-details-marker]:hidden`}>{badge}</summary>}>
        {content}
      </DeferredDetails>
    );
  }
  return <div className={transcriptEntry}>{badge}{content}</div>;
}

function Entry({ entry, ...props }: EntryProps) {
  return (
    <div data-transcript-entry={props.index} data-transcript-anchor={props.identity} data-page-find-indexed={props.indexed ? "" : undefined} className="mb-1 grid min-w-0 grid-cols-1 items-start gap-2 md:grid-cols-[auto_minmax(0,1fr)]">
      <time data-find-document={`${props.index}:time`} dateTime={new Date(entry.ts).toISOString()} className="pt-1 font-mono text-3xs whitespace-nowrap text-dim">
        {formatTime(entry.ts)}
      </time>
      <EntryContent entry={entry} {...props} />
    </div>
  );
}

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
  return <Entry key={row.identity} {...row} active={view.active} retainOnInactive={view.retainOnInactive} indexed={view.indexed} selected={view.selected === row.index ? view.revision : 0} onUserToggle={(open) => view.keep(row.identity, open)} />;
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

function groupLabel(turn: TranscriptTurn, sessionId: string) {
  const { agent, title } = turn.session;
  const prefix = `${agent}:`;
  const trimmed = title.trim();
  const name = trimmed.toLowerCase() === agent.toLowerCase() ? "" : trimmed;
  const subject = agent && name.toLowerCase().startsWith(prefix.toLowerCase()) ? name.slice(prefix.length).trim() : name;
  const turns = turn.lastTurnNumber > turn.turnNumber ? `Turns ${turn.turnNumber}–${turn.lastTurnNumber}` : `Turn ${turn.turnNumber}`;
  return [agent, subject, sessionId, `Session ${turn.sessionNumber}`, turns, formatTime(turn.started)].filter(Boolean).join(" · ");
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

function useTranscriptWindow(rows: Row[], following: boolean) {
  const previous = useRef<Row[]>([]);
  const window = useMemo(() => following
    ? { older: rows.slice(0, Math.max(0, rows.length - 3)), recent: rows.slice(-3), newer: [] }
    : pausedWindow(rows, previous.current), [rows, following]);
  useLayoutEffect(() => {
    if (following) previous.current = window.recent;
  }, [following, window.recent]);
  return window;
}

function useTurnRetention(active: boolean, turn: string | undefined) {
  const navigation = useContext(TranscriptNavigation);
  const following = navigation?.following ?? true;
  const wasActive = useRef(active && following);
  useLayoutEffect(() => {
    if (following) wasActive.current = active;
  }, [active, following]);
  return !following && (wasActive.current || navigation?.readingTurn === turn);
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
  session: TranscriptSession;
  active?: boolean;
  turn?: TranscriptTurn & { order: number };
  isTail?: boolean;
}

function sameSessionView(previous: SessionProps, next: SessionProps): boolean {
  const a = previous.turn?.entries ?? previous.session.entries;
  const b = next.turn?.entries ?? next.session.entries;
  return previous.active === next.active
    && previous.isTail === next.isTail
    && previous.session.sessionId === next.session.sessionId && previous.session.agent === next.session.agent
    && previous.session.title === next.session.title && previous.session.created === next.session.created
    && previous.turn?.order === next.turn?.order && previous.turn?.started === next.turn?.started
    && previous.turn?.sessionNumber === next.turn?.sessionNumber && previous.turn?.turnNumber === next.turn?.turnNumber
    && previous.turn?.lastTurnNumber === next.turn?.lastTurnNumber && previous.turn?.resumed === next.turn?.resumed
    && a.length === b.length && a.every((entry, index) => entry === b[index]);
}

export const TranscriptSessionView = memo(function TranscriptSessionView({ session, active = false, turn, isTail }: SessionProps) {
  const root = useRef<HTMLDetailsElement>(null);
  const navigation = useContext(TranscriptNavigation);
  const retainForReading = useTurnRetention(active, turn?.id);
  const [selection, setSelection] = useState<{ index: number; revision: number } | null>(null);
  const [kept, keep] = useKeptRows();
  const selected = selection?.index ?? null;
  const revision = selection?.revision ?? 0;
  const entries = turn?.entries ?? session.entries;
  const rows = useMemo(() => transcriptRows(entries), [entries]);
  const { older, recent, newer } = useTranscriptWindow(rows, navigation?.following ?? true);
  const documents = useMemo(() => transcriptDocuments(entries), [entries]);
  const indexed = useFindDocuments(root, documents, (key) => {
    navigation?.pause("find");
    setSelection((previous) => ({ index: Number(key.split(":")[0]), revision: (previous?.revision ?? 0) + 1 }));
  });
  const text = useMemo(() => entries.map(entryText).join("\n"), [entries]);
  const shortId = session.sessionId.length > 8 ? `${session.sessionId.slice(0, 8)}…` : session.sessionId;
  const label = turn ? groupLabel(turn, shortId) : sessionLabel(session, formatTime);
  const tooltip = turn && shortId !== session.sessionId ? groupLabel(turn, session.sessionId) : label;
  const view = { active, indexed, selected, revision, retainOnInactive: retainForReading, anchor: navigation?.readingEntry(turn?.id), kept, keep };
  const history = turn ? <GroupedRows older={older} recent={recent} view={view} /> : <><HistoryDetails rows={older.filter((row) => !kept.has(row.identity))} view={view} />{[...older.filter((row) => kept.has(row.identity)), ...recent].map((row) => renderRow(row, view))}</>;
  return (
    <DeferredDetails detailsRef={root} indexed={indexed} forceOpen={revision} retainOnInactive={retainForReading} pinned={kept.size > 0} className={`min-w-0 ${active ? "border-l-2 border-accent bg-accent/5 pl-2" : ""}`} active={active || isTail === true} busy={active} text={text} summary={<summary data-transcript-anchor="summary" onClick={() => navigation?.pause()} className="flex cursor-pointer items-center gap-2 truncate whitespace-nowrap py-1 text-accent" title={tooltip}>
        {turn && <span className="shrink-0 font-mono text-xs text-dim">#{turn.order}</span>}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {active && <span data-log-running="" className="shrink-0"><LoadingIndicator label="Running" /></span>}
      </summary>}>
      {!turn && <div className="pb-1 font-mono text-xs break-all text-dim select-all">session {session.sessionId}</div>}
      {entries.length === 0 && <div className={transcriptEmpty}>{active ? <TypingIndicator /> : "No entries"}</div>}
      {history}
      <HistoryDetails rows={newer} view={view} newer />
    </DeferredDetails>
  );
}, sameSessionView);

interface BodyProps {
  questId: string;
  sessions: TranscriptSession[];
  activeSessionId?: string | null;
  activeAgents?: readonly RunningTranscriptAgent[];
}

const Body = memo(function Body({ questId, sessions, activeSessionId, activeAgents }: BodyProps) {
  const turns = useMemo(() => transcriptTurns(sessions), [sessions]);
  const active = useMemo(() => activeTranscriptTurns(turns, activeAgents, activeSessionId), [turns, activeAgents, activeSessionId]);
  if (sessions.length === 0) return <div className={transcriptEmpty}>Waiting for logs…</div>;
  const latest = new Map(turns.map((turn) => [turn.session.sessionId, turn.id]));
  const tail = turns.findLast((turn) => turn.entries.length > 0)?.id;
  return (
    <div className={transcriptBox}>
      <p className="mb-2 text-xs text-dim">Conversation order · oldest first · a session gets a new entry only when it resumes after another session.</p>
      <ol data-transcript-turns="" aria-label="Log turn order" className="m-0 list-none divide-y divide-line border-l border-line p-0 pl-3">
        {turns.map((turn, index) => (
          <li key={turn.id} data-transcript-turn={turn.id} data-log-turn={index + 1} data-log-session={turn.session.sessionId} className="min-w-0 py-1">
            {latest.get(turn.session.sessionId) === turn.id && <RuntimeQuestions questId={questId} sessionId={turn.session.sessionId} active={active.has(turn.id)} />}
            <TranscriptSessionView session={turn.session} turn={{ ...turn, order: index + 1 }} active={active.has(turn.id)} isTail={turn.id === tail} />
          </li>
        ))}
      </ol>
    </div>
  );
});

interface PanelProps {
  questId: string;
  running?: boolean;
  activeSessionId?: string | null;
  activeAgents?: readonly RunningTranscriptAgent[];
  sessionIds?: readonly string[] | null;
}

export const TranscriptPanel = memo(function TranscriptPanel({ questId, running = false, activeSessionId, activeAgents, sessionIds = null }: PanelProps) {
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
      <TranscriptViewport key={questId} open={open}>
        {!data && !error && <div className={transcriptEmpty}>Loading logs…</div>}
        {data && <Body questId={questId} sessions={data.sessions} activeSessionId={running ? activeSessionId : null} activeAgents={running ? activeAgents : undefined} />}
      </TranscriptViewport>
    </Collapsible>
  );
});
