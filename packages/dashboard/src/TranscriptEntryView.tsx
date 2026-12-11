import { createContext, useContext, type ReactNode } from "react";
import type { TranscriptEntry } from "./api";
import { ExpandableText } from "./components/ExpandableText";
import { ExpandableMarkdown } from "./components/Markdown";
import { CodeBlock, LogBlocks } from "./components/LogBlock";
import { RunningIndicator } from "./components/RunningIndicator";
import { DeferredDetails } from "./components/DeferredDetails";
import { toolBlocks } from "./log-format";
import { formatDateTime, formatTime } from "./time";
import { isTruncated, statusMark, toolCategory } from "./transcript";
import { backgroundLaunch, backgroundResult, shortJobId, type BackgroundJob, type BackgroundResult } from "./transcript-background";
import { toolStatusTone, transcriptChip, transcriptEntry, transcriptIoLabel, transcriptLine, transcriptPre, transcriptRow, transcriptRowStyle } from "./ui";

export const BackgroundJobs = createContext<ReadonlyMap<string, BackgroundJob>>(new Map());

export interface EntryProps {
  entry: TranscriptEntry;
  active: boolean;
  index: number;
  indexed: boolean;
  selected: number;
  identity: string;
  onUserToggle?: (open: boolean) => void;
}

function Truncated({ entry }: { entry: TranscriptEntry }) {
  if (!isTruncated(entry)) return null;
  return <div className="text-3xs text-warn">truncated</div>;
}

function firstLine(text: string): string {
  const line = text.trim().split("\n", 1)[0] ?? "";
  return line.length > 160 ? `${line.slice(0, 160)}…` : line;
}

function exitTone(exitCode: number | null): string {
  if (exitCode === null) return "border-line text-muted";
  return exitCode === 0 ? "border-ok/40 text-ok" : "border-bad/50 text-bad";
}

function finishedStatus(job: BackgroundJob | undefined): string {
  if (job?.exitCode === null || job?.exitCode === undefined) return job?.state ?? "done";
  return `exit ${job.exitCode}`;
}

export function JobChip({ id, job, prefix = "bg" }: { id: string; job: BackgroundJob | undefined; prefix?: string }) {
  const finished = job?.finished !== null && job?.finished !== undefined;
  const tone = finished ? exitTone(job?.exitCode ?? null) : "border-warn/50 text-warn";
  const status = finished ? finishedStatus(job) : "running";
  return (
    <span data-background-job={id} title={id} className={`${transcriptChip} ${tone}`}>
      <span>{prefix} {shortJobId(id)}</span>
      <span aria-hidden="true">·</span>
      <span>{status}</span>
    </span>
  );
}

function ToolSummary({ entry, index, running }: { entry: Extract<TranscriptEntry, { kind: "tool" }>; index: number; running: boolean }) {
  const jobs = useContext(BackgroundJobs);
  const category = toolCategory(entry.name);
  const style = transcriptRowStyle(category, entry.status === "error");
  const job = backgroundLaunch(entry);
  return (
    <summary className={transcriptLine}>
      <span className={style.badge}>{category}</span>
      <span data-find-document={`${index}:name`} title={entry.name} className={`min-w-0 truncate ${style.title}`}>{entry.name}</span>
      <span data-find-document={`${index}:summary`} title={entry.summary.trim() || undefined} className="min-w-0 flex-1 truncate text-muted">{entry.summary.trim() && entry.summary}</span>
      {job && <JobChip id={job} job={jobs.get(job)} />}
      {running ? <RunningIndicator compact /> : <span className={`shrink-0 ${toolStatusTone[entry.status]}`}>{statusMark(entry.status)}</span>}
    </summary>
  );
}

function ToolContent({ entry, active, index, indexed, selected, onUserToggle }: EntryProps & { entry: Extract<TranscriptEntry, { kind: "tool" }> }) {
  const running = active && entry.status === "running";
  const blocks = toolBlocks(entry);
  return (
    <DeferredDetails className={transcriptEntry} busy={running} forceOpen={selected} indexed={indexed} onUserToggle={onUserToggle} text={`${entry.input}\n${entry.output}`} summary={<ToolSummary entry={entry} index={index} running={running} />}>
      <div className="mt-1 border-l border-line pl-3">
        <LogBlocks blocks={blocks.input} label="Input" document={`${index}:input`} />
        <LogBlocks blocks={blocks.output} label="Output" document={`${index}:output`} />
        <Truncated entry={entry} />
      </div>
    </DeferredDetails>
  );
}

function BackgroundContent({ result, index, indexed, selected, onUserToggle }: Omit<EntryProps, "entry"> & { result: BackgroundResult }) {
  const style = transcriptRowStyle("job", result.exitCode !== null && result.exitCode !== 0);
  const jobs = useContext(BackgroundJobs);
  return (
    <DeferredDetails className={transcriptEntry} forceOpen={selected} indexed={indexed} onUserToggle={onUserToggle} text={`${result.command}\n${result.output}`} summary={
      <summary className={transcriptLine}>
        <span className={style.badge}>job done</span>
        <span className="shrink-0 text-muted">background {result.kind} finished</span>
        <span className="min-w-0 flex-1 truncate text-dim">{firstLine(result.command)}</span>
        <JobChip id={result.id} job={jobs.get(result.id) ?? { id: result.id, launched: 0, finished: 1, state: result.state, exitCode: result.exitCode }} />
      </summary>
    }>
      <div className="mt-1 border-l border-line pl-3">
        <div className={transcriptIoLabel}>Command</div>
        <CodeBlock block={{ kind: "shell", language: "bash", label: "", text: result.command }} document={`${index}:command`} />
        <div className={transcriptIoLabel}>Output</div>
        <CodeBlock block={{ kind: "text", language: "", label: "", text: result.output }} document={`${index}:text`} />
      </div>
    </DeferredDetails>
  );
}

function Preview({ kind, entry, indexed, selected, onUserToggle, children }: Omit<EntryProps, "entry" | "active"> & { kind: "prompt" | "reasoning"; entry: Extract<TranscriptEntry, { kind: "prompt" | "reasoning" }>; children: ReactNode }) {
  const style = transcriptRowStyle(kind, false);
  return (
    <DeferredDetails className={transcriptEntry} indexed={indexed} forceOpen={selected} onUserToggle={onUserToggle} text={entry.text} summary={
      <summary className={transcriptLine}>
        <span className={style.badge}>{kind}</span>
        <span className={`min-w-0 flex-1 truncate ${style.title}${kind === "reasoning" ? " italic" : ""}`}>{firstLine(entry.text)}</span>
      </summary>
    }>
      <div className={`mt-1 border-l pl-3 ${kind === "prompt" ? "border-prompt/40" : "border-line"}`}>
        {children}
      </div>
    </DeferredDetails>
  );
}

function EntryContent({ entry, ...props }: EntryProps) {
  switch (entry.kind) {
    case "tool":
      return <ToolContent entry={entry} {...props} />;
    case "text":
      return <div className={`${transcriptEntry} border-l-2 border-accent/30 pl-2`}><div data-find-document={`${props.index}:text`}><ExpandableMarkdown text={entry.text} selected={props.selected} /></div><Truncated entry={entry} /></div>;
    case "error":
      return <div className={transcriptEntry}><span className={transcriptRowStyle("error", true).badge}>error</span><pre data-find-document={`${props.index}:text`} className={`${transcriptPre} text-bad`}><ExpandableText text={entry.text} links /></pre></div>;
    case "prompt": {
      const result = backgroundResult(entry);
      if (result) return <BackgroundContent result={result} {...props} />;
      return <Preview kind="prompt" entry={entry} {...props}><pre data-find-document={`${props.index}:text`} className={`${transcriptPre} text-prompt`}><ExpandableText text={entry.text} links /></pre><Truncated entry={entry} /></Preview>;
    }
    case "reasoning":
      return <div className={`${transcriptEntry} ${transcriptLine}`}>
        <span className={transcriptRowStyle("reasoning", false).badge}>reasoning</span>
        <span data-find-document={`${props.index}:text`} title={entry.text} className="min-w-0 flex-1 truncate italic text-muted">{firstLine(entry.text).replace(/^\*+|\*+$/g, "")}</span>
        {entry.truncated && <span className="text-3xs text-warn">truncated</span>}
      </div>;
  }
}

export function Entry({ entry, ...props }: EntryProps) {
  return (
    <div data-transcript-entry={props.index} data-transcript-anchor={props.identity} data-page-find-indexed={props.indexed ? "" : undefined} className={transcriptRow}>
      <time data-find-document={`${props.index}:time`} dateTime={new Date(entry.ts).toISOString()} title={formatDateTime(entry.ts)} className="pt-px font-mono text-3xs whitespace-nowrap text-dim">
        {formatTime(entry.ts)}
      </time>
      <EntryContent entry={entry} {...props} />
    </div>
  );
}
