import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { LogEntry, LogLevel, LogsView } from "../api";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { FilterBar } from "../components/FilterBar";
import { FilterSelect, PageLayout, PageTitle, Segmented } from "../components/Page";
import { matchesQuery } from "../filter";
import { asString, isRecord } from "../json";
import { formatTime } from "../time";
import { ghostButton, terminal } from "../ui";
import { frameBatch } from "../frame-batch";
import { Pager, usePaging } from "../components/Pager";
import { DEFAULT_PAGE_SIZE } from "../paging";
import { usePageFindQuery } from "../page-find-state";
import { closeTopmost } from "../dismissal";
import { LinkedText, RepositoryLinks } from "../components/LinkedText";
import { repositoryContext } from "../repository-links";

const LEVELS: readonly LogLevel[] = ["trace", "debug", "info", "warn", "error", "fatal"];
const KEEP = 1000;
const fieldsCache = new WeakMap<LogEntry, string>();
const identities = new WeakMap<LogEntry, number>();
let nextIdentity = 0;

const deliveryLabels = {
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
  disconnected: "Disconnected",
  offline: "Offline",
  active: "Live delivery active",
  paused: "Paused",
};
type DeliveryStatus = keyof typeof deliveryLabels;
type ConnectionStatus = Exclude<DeliveryStatus, "paused">;

function fieldsOf(entry: LogEntry): string {
  const known = fieldsCache.get(entry);
  if (known !== undefined) return known;
  const fields = Object.keys(entry.fields).length > 0 ? JSON.stringify(entry.fields) : "";
  fieldsCache.set(entry, fields);
  return fields;
}

function identity(entry: LogEntry): string {
  if (entry.id !== undefined) return `file-${entry.id}`;
  let id = identities.get(entry);
  if (id === undefined) { id = nextIdentity++; identities.set(entry, id); }
  return String(id);
}

function logText(entry: LogEntry): string {
  return `${formatTime(entry.ts)}\n${entry.level}\n${entry.msg}\n${fieldsOf(entry)}`;
}

const levelTone: Record<LogLevel, string> = {
  trace: "text-dim",
  debug: "text-muted",
  info: "text-accent",
  warn: "text-warn",
  error: "text-bad",
  fatal: "text-bad font-bold",
};

export function parseLogEvent(data: string): LogEntry | null {
  try {
    const raw: unknown = JSON.parse(data);
    if (!isRecord(raw)) return null;
    const level = LEVELS.find((l) => l === raw["level"]);
    if (level === undefined || typeof raw["ts"] !== "number") return null;
    const entry: LogEntry = { ts: raw["ts"], level, msg: asString(raw["msg"]), fields: isRecord(raw["fields"]) ? raw["fields"] : {} };
    if (typeof raw["id"] === "string") entry.id = raw["id"];
    return entry;
  } catch {
    return null;
  }
}

function mergeLogs(current: LogEntry[], incoming: LogEntry[]): LogEntry[] {
  const known = new Set(current.map((entry) => entry.id));
  const added = incoming.filter((entry) => {
    if (entry.id === undefined) return true;
    if (known.has(entry.id)) return false;
    known.add(entry.id);
    return true;
  });
  return added.length === 0 ? current : [...current, ...added].slice(-KEEP);
}

function useTail(level: LogLevel, live: boolean, snapshot: LogsView) {
  const [entries, setEntries] = useState<LogEntry[]>(() => snapshot.entries.slice(-KEEP));
  const [connection, setConnection] = useState<ConnectionStatus>("connecting");
  const cursor = useRef(snapshot.cursor);
  useEffect(() => {
    setConnection("connecting");
    if (!live) return;
    let offline = !window.navigator.onLine;
    let source: EventSource | undefined;
    const batch = frameBatch<LogEntry>((incoming) => setEntries((current) => mergeLogs(current, incoming)), undefined, KEEP);
    function connect() {
      const params = new URLSearchParams({ level });
      if (cursor.current !== undefined) params.set("cursor", cursor.current);
      const es = new EventSource(`/api/logs/stream?${params}`);
      source = es;
      es.addEventListener("log", (ev) => {
        if (source !== es || !(ev instanceof MessageEvent) || typeof ev.data !== "string") return;
        const entry = parseLogEvent(ev.data);
        if (entry === null) return;
        if (entry.id !== undefined) cursor.current = entry.id;
        batch.push(entry);
      });
      es.addEventListener("ready", (ev) => {
        if (source !== es || !(ev instanceof MessageEvent)) return;
        if (ev.lastEventId) cursor.current = ev.lastEventId;
        if (!offline) setConnection("active");
      });
      es.addEventListener("error", () => {
        if (source !== es || offline) return;
        setConnection(es.readyState === EventSource.CLOSED ? "disconnected" : "reconnecting");
      });
    }
    function onOffline() {
      offline = true;
      setConnection("offline");
    }
    function onOnline() {
      if (!offline) return;
      offline = false;
      setConnection("reconnecting");
      if (source?.readyState === EventSource.CONNECTING) return;
      source?.close();
      connect();
    }
    if (offline) setConnection("offline");
    connect();
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      const closing = source;
      source = undefined;
      batch.flush();
      closing?.close();
    };
  }, [level, live]);
  return { entries, connection };
}

export const LogLine = memo(function LogLine({ entry: e, id, find }: { entry: LogEntry; id?: string; find?: Record<string, string | undefined> }) {
  const fields = fieldsOf(e);
  return (
    <div {...find} data-nav-item={id ?? String(e.ts)} className="flex gap-2 py-0.5">
      <time className="shrink-0 text-dim tabular-nums">{formatTime(e.ts)}</time>
      <span className={`w-11 shrink-0 uppercase ${levelTone[e.level]}`}>{e.level}</span>
      <RepositoryLinks.Provider value={repositoryContext(e.fields)}>
        <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">
          <LinkedText text={e.msg} />
          {fields !== "" && <span className="text-dim"> <LinkedText text={fields} /></span>}
        </span>
      </RepositoryLinks.Provider>
    </div>
  );
});

function useLogHistory(tail: LogEntry[], text: string) {
  const [review, setReview] = useState<LogEntry[] | null>(null);
  const history = review ?? tail;
  const entries = useMemo(() => text === "" ? history : history.filter((entry) => matchesQuery(text, entry.msg, fieldsOf(entry))), [history, text]);
  return {
    entries,
    total: history.length,
    following: review === null,
    startReview: () => setReview((current) => current ?? tail),
    follow: () => setReview(null),
  };
}

interface LogControls {
  text: string;
  setText: (value: string) => void;
  live: boolean;
  resume: () => void;
}

const LogView = memo(function LogView({ tail, controls }: { tail: LogEntry[]; controls: LogControls }) {
  const { text, setText, live, resume } = controls;
  const { entries, total, following, startReview, follow } = useLogHistory(tail, text);
  const viewport = useRef<HTMLDivElement>(null);
  const logEnd = useRef<HTMLDivElement>(null);
  const focusAfterJump = useRef(false);
  const finding = usePageFindQuery().trim() !== "";
  const paging = usePaging(entries, "Log entries", "", logText);
  const lastPage = Math.max(1, Math.ceil(entries.length / paging.pager.size));
  const hasPager = entries.length > DEFAULT_PAGE_SIZE;
  const showJump = !following || !live;
  const { onPage, page } = paging.pager;
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !following || finding) return;
    if (page !== lastPage) {
      onPage(lastPage);
      return;
    }
    element.scrollTop = element.scrollHeight;
    if (live && focusAfterJump.current) {
      focusAfterJump.current = false;
      element.focus({ preventScroll: true });
      logEnd.current?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [paging.rows, following, finding, lastPage, page, onPage, live]);
  const jump = () => {
    if (finding) closeTopmost();
    focusAfterJump.current = true;
    follow();
    resume();
  };
  return <>
    {total > 0 && <FilterBar
      query={text}
      onQuery={setText}
      label="Search logs"
      placeholder="Search message or fields…"
      shown={entries.length}
      total={total}
    />}
    <div ref={paging.findRef}>
      <div ref={viewport} onScroll={(event) => {
        const element = event.currentTarget;
        if (following && !finding && page === lastPage && element.scrollHeight - element.clientHeight - element.scrollTop > 1) startReview();
      }} className={entries.length === 0 ? "" : `${terminal} min-w-0 max-h-[max(16rem,calc(100dvh-16rem))] overscroll-contain [overflow-anchor:none] px-3 py-2.5`}
      role="log" aria-label="Log entries" aria-live="off" tabIndex={0}>
        {paging.rows.map((entry) => <LogLine key={identity(entry)} id={identity(entry)} entry={entry} find={paging.findProps(entry)} />)}
        {entries.length === 0 && <EmptyState title={total === 0 ? "No log entries" : "No matching log entries"} />}
        <div ref={logEnd} aria-hidden="true" />
      </div>
      <div className={`flex flex-wrap items-start gap-x-4 ${showJump ? "max-sm:sticky max-sm:bottom-[env(safe-area-inset-bottom)] max-sm:z-10" : ""} ${hasPager ? "max-sm:bg-panel" : "max-sm:justify-end"}`}>
        {showJump && <button type="button" className={`${ghostButton} mt-3 max-sm:mb-3 max-sm:bg-panel ${hasPager ? "" : "max-sm:shadow-lg"}`} onClick={jump}>Jump to latest</button>}
        {hasPager && <div className="min-w-0 grow">
          <Pager {...paging.pager} onPage={(next) => {
            if (next < lastPage) startReview();
            onPage(next);
          }} />
        </div>}
      </div>
    </div>
  </>;
});

function TailStatus({ status }: { status: DeliveryStatus }) {
  return <p role="status" aria-live="polite" className="text-sm text-muted">{deliveryLabels[status]}</p>;
}

export function LogsPage() {
  const [level, setLevel] = useState<LogLevel>("info");
  const [live, setLive] = useState(true);
  const [text, setText] = useState("");
  const controls = useMemo(() => ({ text, setText, live, resume: () => setLive(true) }), [text, live]);
  const query = useQuery({
    queryKey: ["logs", level],
    queryFn: async () => ({ level, snapshot: await api.logs(level, 300, true) }),
    placeholderData: keepPreviousData,
    staleTime: "static",
    gcTime: 0,
  });
  const waiting = level !== query.data?.level;
  const pendingStatus = query.isError ? "disconnected" : "connecting";
  const override = live ? undefined : "paused";
  return (
    <PageLayout>
      <PageTitle
        title="Logs"
        blurb={query.data?.snapshot.path ?? undefined}
        actions={
          <div className="flex flex-wrap gap-2">
            <FilterSelect label="Min level" value={level} options={LEVELS} onChange={setLevel} />
            <Segmented
              label="Live tail"
              value={live ? "live" : "paused"}
              options={["live", "paused"] as const}
              onChange={(v) => setLive(v === "live")}
            />
          </div>
        }
      />
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      {!query.data && <TailStatus status={override ?? pendingStatus} />}
      <Reveal loading={query.isPending} fallback={<Skeleton rows={6} />}>
        {query.data && <LogTail key={query.data.level} level={query.data.level} statusOverride={override ?? (waiting ? pendingStatus : undefined)}
          snapshot={query.data.snapshot} controls={controls} />}
      </Reveal>
    </PageLayout>
  );
}

function LogTail({ level, statusOverride, snapshot, controls }: {
  level: LogLevel;
  statusOverride: DeliveryStatus | undefined;
  snapshot: LogsView;
  controls: LogControls;
}) {
  const { entries: tail, connection } = useTail(level, statusOverride === undefined, snapshot);
  return <>
    <TailStatus status={statusOverride ?? connection} />
    <LogView tail={tail} controls={controls} />
  </>;
}
