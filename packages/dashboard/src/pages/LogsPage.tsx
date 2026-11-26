import { useEffect, useRef, useState } from "react";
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

const LEVELS: readonly LogLevel[] = ["trace", "debug", "info", "warn", "error", "fatal"];
const KEEP = 1000;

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
  useEffect(() => {
    setExtra([]);
    if (!live) return;
    const es = new EventSource(`/api/logs/stream?level=${level}`);
    es.addEventListener("log", (ev) => {
      const entry = parseLogEvent(ev instanceof MessageEvent && typeof ev.data === "string" ? ev.data : "");
      if (entry) setExtra((cur) => [...cur, entry].slice(-KEEP));
    });
    return () => es.close();
  }, [level, live]);
  return [...(initial ?? []), ...extra].slice(-KEEP);
}

export function LogLine({ entry: e, id }: { entry: LogEntry; id?: string }) {
  const fields = Object.keys(e.fields).length > 0 ? JSON.stringify(e.fields) : "";
  return (
    <div data-nav-item={id ?? String(e.ts)} className="flex gap-2 py-0.5">
      <time className="shrink-0 text-dim tabular-nums">{formatTime(e.ts)}</time>
      <span className={`w-11 shrink-0 uppercase ${levelTone[e.level]}`}>{e.level}</span>
      <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">
        {e.msg}
        {fields !== "" && <span className="text-dim"> {fields}</span>}
      </span>
    </div>
  );
}

export function LogsPage() {
  const [level, setLevel] = useState<LogLevel>("info");
  const [live, setLive] = useState(true);
  const query = useQuery({ queryKey: ["logs", level], queryFn: () => api.logs(level, 300), refetchOnWindowFocus: false });
  const tail = useTail(level, live, query.data?.entries);
  const [text, setText] = useState("");
  const entries = tail.filter((e) => matchesQuery(text, e.msg, JSON.stringify(e.fields)));
  const log = useRef<HTMLDivElement>(null);
  const count = entries.length;
  useEffect(() => {
    const element = log.current;
    if (live && count >= 0 && element) element.scrollTop = element.scrollHeight;
  }, [count, live]);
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
      {entries.length > 0 && (
        <div ref={log} className={`${terminal} min-w-0 max-h-[max(16rem,calc(100dvh-16rem))] overscroll-contain px-3 py-2.5`} role="log" aria-live="off">
          {entries.map((e, i) => (
            <LogLine key={`${String(e.ts)}-${String(i)}`} id={`${String(e.ts)}-${String(i)}`} entry={e} />
          ))}
        </div>
      )}
      </Reveal>
    </PageLayout>
  );
}
