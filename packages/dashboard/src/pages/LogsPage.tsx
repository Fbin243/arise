import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { LogEntry, LogLevel } from "../api";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { FilterBar } from "../components/FilterBar";
import { FilterSelect, PageLayout, PageTitle, Segmented } from "../components/Page";
import { matchesQuery } from "../filter";
import { asString, isRecord } from "../json";
import { formatTime } from "../time";
import { terminal } from "../ui";
import { frameBatch } from "../frame-batch";
import { Pager, usePaging } from "../components/Pager";
import { usePageFindQuery } from "../page-find-state";
import { LinkedText, RepositoryLinks } from "../components/LinkedText";
import { repositoryContext } from "../repository-links";

const LEVELS: readonly LogLevel[] = ["trace", "debug", "info", "warn", "error", "fatal"];
const KEEP = 1000;
const fieldsCache = new WeakMap<LogEntry, string>();
const identities = new WeakMap<LogEntry, number>();
let nextIdentity = 0;

function fieldsOf(entry: LogEntry): string {
  const known = fieldsCache.get(entry);
  if (known !== undefined) return known;
  const fields = Object.keys(entry.fields).length > 0 ? JSON.stringify(entry.fields) : "";
  fieldsCache.set(entry, fields);
  return fields;
}

function identity(entry: LogEntry): string {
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
    return { ts: raw["ts"], level, msg: asString(raw["msg"]), fields: isRecord(raw["fields"]) ? raw["fields"] : {} };
  } catch {
    return null;
  }
}

function useTail(level: LogLevel, live: boolean, initial: LogEntry[] | undefined): LogEntry[] {
  const [extra, setExtra] = useState<LogEntry[]>([]);
  useEffect(() => setExtra([]), [level]);
  useEffect(() => {
    if (!live) return;
    const es = new EventSource(`/api/logs/stream?level=${level}`);
    const batch = frameBatch<LogEntry>((entries) => setExtra((current) => [...current, ...entries].slice(-KEEP)), undefined, KEEP);
    es.addEventListener("log", (ev) => {
      const entry = parseLogEvent(ev instanceof MessageEvent && typeof ev.data === "string" ? ev.data : "");
      if (entry) batch.push(entry);
    });
    return () => { batch.flush(); batch.cancel(); es.close(); };
  }, [level, live]);
  return useMemo(() => [...(initial ?? []), ...extra].slice(-KEEP), [initial, extra]);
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

function LogRows({ entries, live }: { entries: LogEntry[]; live: boolean }) {
  const log = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const finding = usePageFindQuery().trim() !== "";
  const paging = usePaging(entries, "Log entries", "", logText);
  const last = entries.at(-1);
  const lastPage = Math.max(1, Math.ceil(entries.length / paging.pager.size));
  const { onPage, page } = paging.pager;
  useEffect(() => {
    if (!live || !pinned.current || finding) return;
    if (page !== lastPage) onPage(lastPage);
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [last, live, finding, lastPage, page, onPage]);
  return <div ref={paging.findRef}>
    <div ref={log} onScroll={(event) => {
      const element = event.currentTarget;
      pinned.current = element.scrollHeight - element.clientHeight - element.scrollTop < 24;
    }} className={`${terminal} min-w-0 max-h-[max(16rem,calc(100dvh-16rem))] overscroll-contain px-3 py-2.5`} role="log" aria-live="off">
      {paging.rows.map((entry) => <LogLine key={identity(entry)} id={identity(entry)} entry={entry} find={paging.findProps(entry)} />)}
    </div>
    <Pager {...paging.pager} onPage={(next) => { pinned.current = false; onPage(next); }} />
  </div>;
}

export function LogsPage() {
  const [level, setLevel] = useState<LogLevel>("info");
  const [live, setLive] = useState(true);
  const query = useQuery({ queryKey: ["logs", level], queryFn: () => api.logs(level, 300), refetchOnWindowFocus: false });
  const tail = useTail(level, live, query.data?.entries);
  const [text, setText] = useState("");
  const entries = useMemo(() => tail.filter((entry) => matchesQuery(text, entry.msg, fieldsOf(entry))), [tail, text]);
  return (
    <PageLayout>
      <PageTitle
        title="Logs"
        blurb={query.data?.path ?? undefined}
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
      <Reveal loading={query.isPending} fallback={<Skeleton rows={6} />}>
      {tail.length > 0 && (
        <FilterBar
          query={text}
          onQuery={setText}
          label="Search logs"
          placeholder="Search message or fields…"
          shown={entries.length}
          total={tail.length}
        />
      )}
      {query.data && tail.length === 0 && <EmptyState title="No log entries" />}
      {tail.length > 0 && entries.length === 0 && <EmptyState title="No matching log entries" />}
      {entries.length > 0 && <LogRows entries={entries} live={live} />}
      </Reveal>
    </PageLayout>
  );
}
