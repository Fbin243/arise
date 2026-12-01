import { memo, useMemo, useRef, useState } from "react";
import { ExpandableText } from "./components/ExpandableText";
import { ActionLabel } from "./components/Icon";
import { useQuery } from "@tanstack/react-query";
import { type TranscriptEntry, type TranscriptSession } from "./api";
import { transcriptReader } from "./transcript-query";
import { useTranscriptFollow } from "./transcript-follow";
import { transcriptDocuments } from "./transcript-documents";
import { useFindDocuments } from "./page-find-index";
import { Collapsible } from "./components/Collapsible";
import { LoadingIndicator } from "./components/EmptyState";
import { RuntimeQuestions } from "./RuntimeQuestions";
import { DeferredDetails } from "./components/DeferredDetails";
import { formatDateTime } from "./time";
import { activeTranscriptTurns, isTruncated, sessionLabel, statusMark, toolCategory, transcriptTurns, type RunningTranscriptAgent, type TranscriptTurn } from "./transcript";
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

interface EntryProps {
  entry: TranscriptEntry;
  active: boolean;
  index: number;
  indexed: boolean;
  selected: number;
  anchorKey?: string;
}

function ToolContent({ entry, active, index, indexed, selected }: EntryProps & { entry: Extract<TranscriptEntry, { kind: "tool" }> }) {
  const running = active && entry.status === "running";
  const status = toolStatusTone[entry.status];
  const category = toolCategory(entry.name);
  return (
    <DeferredDetails className={`${transcriptEntry} ${transcriptEntryTone.tool}`} active={running} busy={running} forceOpen={selected} indexed={indexed} text={`${entry.input}\n${entry.output}`} summary={<summary className={`${transcriptSummary} flex flex-wrap items-baseline gap-2`}>
        <span className={transcriptBadge[category]}>{category}</span>
        <span data-find-document={`${index}:name`} className={entry.status === "error" ? status.name : toolNameTone[category]}>{entry.name}</span>
        <span data-find-document={`${index}:summary`} className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere text-muted"><ExpandableText text={entry.summary || "Processing ..."} /></span>
        <span className={status.mark}>{statusMark(entry.status)}</span>
      </summary>}>
      <div className={transcriptIoLabel}>Input</div>
      <pre data-find-document={`${index}:input`} className={transcriptToolPre}><ExpandableText text={entry.input.trim() ? entry.input : "Processing ..."} /></pre>
      <div className={transcriptIoLabel}>Output</div>
      <pre data-find-document={`${index}:output`} className={transcriptToolPre}><ExpandableText text={entry.output.trim() ? entry.output : "Processing ..."} /></pre>
      <Truncated entry={entry} />
    </DeferredDetails>
  );
}

function EntryContent({ entry, ...props }: EntryProps) {
  const tone = `${transcriptEntry} ${transcriptEntryTone[entry.kind]}`;
  switch (entry.kind) {
    case "text":
      return (
        <div className={tone}>
          <pre data-find-document={`${props.index}:text`} className={transcriptPre}><ExpandableText text={entry.text} /></pre>
          <Truncated entry={entry} />
        </div>
      );
    case "reasoning":
      return null;
    case "prompt":
      return (
        <DeferredDetails className={tone} indexed={props.indexed} forceOpen={props.selected} text={entry.text} summary={<summary className={transcriptSummary}>
            <span className={transcriptBadge.prompt}>prompt</span>
          </summary>}>
          <pre data-find-document={`${props.index}:text`} className={`${transcriptPre} text-muted`}><ExpandableText text={entry.text} /></pre>
          <Truncated entry={entry} />
        </DeferredDetails>
      );
    case "tool":
      return <ToolContent entry={entry} {...props} />;
    case "error":
      return (
        <div className={tone}>
          <pre data-find-document={`${props.index}:text`} className={transcriptPre}><ExpandableText text={entry.text} /></pre>
        </div>
      );
  }
}

function Entry({ entry, ...props }: EntryProps) {
  if (entry.kind === "reasoning") return null;
  return (
    <div data-log-anchor={props.anchorKey} data-page-find-indexed={props.indexed ? "" : undefined} className="mb-1 grid min-w-0 grid-cols-1 items-start gap-2 md:grid-cols-[auto_minmax(0,1fr)]">
      <time data-find-document={`${props.index}:time`} dateTime={new Date(entry.ts).toISOString()} className="pt-1 font-mono text-3xs whitespace-nowrap text-dim">
        {formatTime(entry.ts)}
      </time>
      <EntryContent entry={entry} {...props} />
    </div>
  );
}

function entryText(entry: TranscriptEntry): string {
  if (entry.kind === "reasoning") return "";
  if (entry.kind === "tool") return `${entry.name}\n${entry.summary}\n${entry.input}\n${entry.output}`;
  return entry.text;
}

function History({ entries, active, selected, indexed, revision, prefix }: { entries: TranscriptEntry[]; active: boolean; selected: number | null; indexed: boolean; revision: number; prefix: string }) {
  const [limit, setLimit] = useState(25);
  const start = selected === null ? Math.max(0, entries.length - limit) : Math.max(0, selected - Math.floor(limit / 2));
  const end = selected === null ? entries.length : Math.min(entries.length, selected + Math.floor(limit / 2) + 1);
  const visible = entries.flatMap((entry, index) => {
    const running = active && entry.kind === "tool" && entry.status === "running";
    if (!running && (index < start || index >= end)) return [];
    return [<Entry key={`${entry.ts}-${index}`} anchorKey={`${prefix}:${index}`} entry={entry} index={index} active={active} indexed={indexed} selected={selected === index ? revision : 0} />];
  });
  return <>{visible}{visible.length < entries.length && <button type="button" className={ghostButton} onClick={() => setLimit((value) => value + 25)}>Show more earlier logs ({entries.length - visible.length})</button>}</>;
}

interface SessionProps {
  session: TranscriptSession;
  active?: boolean;
  turn?: TranscriptTurn & { order: number };
  anchor?: string | null;
}

function sameSessionView(previous: SessionProps, next: SessionProps): boolean {
  const a = previous.turn?.entries ?? previous.session.entries;
  const b = next.turn?.entries ?? next.session.entries;
  return previous.active === next.active && previous.anchor === next.anchor
    && previous.session.sessionId === next.session.sessionId && previous.session.agent === next.session.agent
    && previous.session.title === next.session.title && previous.session.created === next.session.created
    && previous.session.sessionName === next.session.sessionName && previous.session.step === next.session.step
    && previous.turn?.order === next.turn?.order && previous.turn?.started === next.turn?.started
    && previous.turn?.sessionNumber === next.turn?.sessionNumber && previous.turn?.turnNumber === next.turn?.turnNumber
    && a.length === b.length && a.every((entry, index) => entry === b[index]);
}

export const TranscriptSessionView = memo(function TranscriptSessionView({ session, active = false, turn, anchor }: SessionProps) {
  const root = useRef<HTMLDetailsElement>(null);
  const [selection, setSelection] = useState<{ index: number; revision: number } | null>(null);
  const selected = selection?.index ?? null;
  const revision = selection?.revision ?? 0;
  const prefix = turn?.id ?? session.sessionId;
  const anchored = anchor?.startsWith(`${prefix}:`) ? Number(anchor.slice(prefix.length + 1)) : null;
  const entries = useMemo(() => turn?.entries ?? session.entries.filter((entry) => entry.kind !== "reasoning"), [turn?.entries, session.entries]);
  const recent = useMemo(() => entries.slice(-3), [entries]);
  const older = useMemo(() => entries.slice(0, -3), [entries]);
  const documents = useMemo(() => transcriptDocuments(entries), [entries]);
  const indexed = useFindDocuments(root, documents, (key) => setSelection((previous) => ({ index: Number(key.split(":")[0]), revision: (previous?.revision ?? 0) + 1 })));
  const text = useMemo(() => entries.map(entryText).join("\n"), [entries]);
  const historyText = useMemo(() => older.map(entryText).join("\n"), [older]);
  let historyRevision = 0;
  if (selected !== null && selected < older.length) historyRevision = revision;
  if (anchored !== null && anchored < older.length) historyRevision = Math.max(1, historyRevision);
  const label = sessionLabel({ ...session, created: turn?.started ?? session.created }, formatTime);
  return (
    <DeferredDetails detailsRef={root} indexed={indexed} forceOpen={anchored === null ? revision : Math.max(1, revision)} className={`min-w-0 ${active ? "border-l-2 border-accent bg-accent/5 pl-2" : ""}`} active={active} busy={active} text={text} summary={<summary className="flex cursor-pointer items-center gap-2 truncate whitespace-nowrap py-1 text-accent" title={label}>
        {turn && <span className="shrink-0 font-mono text-xs text-dim">#{turn.order}</span>}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {active && <span data-log-running="" className="shrink-0"><LoadingIndicator label="Running" /></span>}
      </summary>}>
      {turn && <div className="mb-1 font-mono text-xs text-dim">{turn.turnNumber > 1 ? `Continued session ${turn.sessionNumber}` : `Session ${turn.sessionNumber}`} · Turn {turn.turnNumber}</div>}
      <div className="pb-1 font-mono text-xs break-all text-dim select-all">session {session.sessionId}</div>
      {entries.length === 0 && <div className={transcriptEmpty}>{active ? "Processing ..." : "No entries"}</div>}
      {older.length > 0 && <DeferredDetails className="mb-2" indexed={indexed} forceOpen={historyRevision} text={historyText} active={active && older.some((entry) => entry.kind === "tool" && entry.status === "running")} summary={<summary className={transcriptSummary}>Earlier logs ({older.length})</summary>}>
        <History prefix={prefix} entries={older} active={active} selected={selected !== null && selected < older.length ? selected : anchored} indexed={indexed} revision={revision} />
      </DeferredDetails>}
      {recent.map((e, i) => <Entry key={`${String(e.ts)}-${String(older.length + i)}`} anchorKey={`${prefix}:${older.length + i}`} entry={e} index={older.length + i} active={active} indexed={indexed} selected={selected === older.length + i ? revision : 0} />)}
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
  const follow = useTranscriptFollow();
  if (sessions.length === 0) return <div className={transcriptEmpty}>Waiting for logs…</div>;
  const latest = new Map(turns.map((turn) => [turn.session.sessionId, turn.id]));
  return (
    <div className={transcriptBox}>
      {!follow.following && <button type="button" className={ghostButton} onClick={follow.jump}>Jump to latest</button>}
      <div ref={follow.viewport} onScroll={follow.scroll} className="max-h-[65vh] overflow-y-auto overscroll-contain [overflow-anchor:none]" aria-label="Transcript viewport" tabIndex={0}>
      <div ref={follow.content}>
      <p className="mb-2 text-xs text-dim">Conversation order · oldest first · a new prompt starts a turn, not necessarily a retry.</p>
      <ol aria-label="Log turn order" className="m-0 list-none divide-y divide-line border-l border-line p-0 pl-3">
        {turns.map((turn, index) => (
          <li key={turn.id} data-log-turn={index + 1} data-log-session={turn.session.sessionId} className="min-w-0 py-1">
            {latest.get(turn.session.sessionId) === turn.id && <RuntimeQuestions questId={questId} sessionId={turn.session.sessionId} active={active.has(turn.id)} />}
            <TranscriptSessionView anchor={follow.anchor} session={turn.session} turn={{ ...turn, order: index + 1 }} active={active.has(turn.id)} />
          </li>
        ))}
      </ol>
      </div>
      </div>
    </div>
  );
});

interface PanelProps {
  questId: string;
  running?: boolean;
  activeSessionId?: string | null;
  activeAgents?: readonly RunningTranscriptAgent[];
}

export const TranscriptPanel = memo(function TranscriptPanel({ questId, running = false, activeSessionId, activeAgents }: PanelProps) {
  const [open, setOpen] = useState(true);
  const read = useMemo(() => transcriptReader(questId), [questId]);
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["transcript", questId],
    queryFn: read,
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
      {!data && !error && <div className={transcriptEmpty}>Loading logs…</div>}
      {data && <Body questId={questId} sessions={data.sessions} activeSessionId={running ? activeSessionId : null} activeAgents={running ? activeAgents : undefined} />}
    </Collapsible>
  );
});
