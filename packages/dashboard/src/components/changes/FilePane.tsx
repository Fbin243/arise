import { useMemo, useState } from "react";
import { problemsOf } from "../../api";
import { errorText, hint, iconButton, meta, tab, tabOff, tabOn, tabs } from "../../ui";
import type { ContentRev, DiffHunk, FileChange, FileContent } from "../../workdir-api";
import { Dropdown } from "../Dropdown";
import { ActionLabel } from "../Icon";
import { LoadingIndicator } from "../EmptyState";
import { DIFF_ROW_HEIGHT, DiffView, type DiffMode, VirtualRows } from "./DiffView";
import { CodeText, useCodeTokens } from "../syntax-highlight";
import { languageFor } from "./highlight";
import { KIND_MARK } from "./tree-model";
import { useWorkdirDiff, useWorkdirFile } from "./use-workdir";
import { FileTools } from "./FileTools";
import { LineComment, type LineSelection } from "./LineComment";

export type PaneView = "diff" | "file";

export interface PaneSettings {
  view: PaneView;
  mode: DiffMode;
  context: number;
  ignoreWhitespace: boolean;
  rev: ContentRev;
}

export const DEFAULT_PANE: PaneSettings = { view: "diff", mode: "unified", context: 3, ignoreWhitespace: false, rev: "work" };

interface Props {
  questId: string;
  path: string;
  change: FileChange | null;
  vcs: boolean;
  live: boolean;
  range?: string | undefined;
  readOnly?: boolean | undefined;
  settings: PaneSettings;
  onSettings: (next: PaneSettings) => void;
  onRevertFile?: (() => void) | undefined;
  onRevertHunk?: ((hunk: DiffHunk, context: number) => void) | undefined;
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: readonly [T, string][]; onChange: (next: T) => void; label: string }) {
  return (
    <div className={tabs} role="group" aria-label={label}>
      {options.map(([key, text]) => (
        <button key={key} type="button" aria-pressed={value === key} className={`${tab} ${value === key ? tabOn : tabOff}`} onClick={() => onChange(key)}>
          {text}
        </button>
      ))}
    </div>
  );
}

const CONTEXT_LINES = [0, 3, 10, 25, 50].map((lines) => ({ value: String(lines), label: `${String(lines)} lines` }));

const REVS: readonly [ContentRev, string][] = [["work", "Working"], ["head", "Saved"], ["base", "Base"]];

function DiffControls({ settings, onSettings }: { settings: PaneSettings; onSettings: Props["onSettings"] }) {
  return (
    <>
      <Segmented label="Diff layout" value={settings.mode} options={[["unified", "Unified"], ["split", "Split"]]} onChange={(mode) => onSettings({ ...settings, mode })} />
      <Dropdown label="Context lines" className="w-auto" value={String(settings.context)} options={CONTEXT_LINES} onChange={(next) => onSettings({ ...settings, context: Number(next) })} />
      <label className="flex items-center gap-1.5 text-xs text-muted">
        <input type="checkbox" checked={settings.ignoreWhitespace} onChange={(event) => onSettings({ ...settings, ignoreWhitespace: event.currentTarget.checked })} />
        Hide whitespace
      </label>
    </>
  );
}

function ContentView({ content }: { content: FileContent }) {
  const lines = useMemo(() => (content.text ?? "").split("\n"), [content.text]);
  const language = languageFor(content.path, lines.length);
  const documents = useMemo(() => [content.text ?? ""], [content.text]);
  const tokens = useCodeTokens(documents, language)[0];
  const numbered = useMemo(() => lines.map((text, index) => ({ text, number: index + 1 })), [lines]);
  if (!content.exists) return <p className={`${hint} p-3`}>The file does not exist in this version.</p>;
  if (content.binary) return <p className={`${hint} p-3`}>Binary file, {content.size} bytes.</p>;
  const width = `calc(${String(Math.max(...lines.map((line) => line.length), 0))}ch + 5rem)`;
  return (
    <div className="log-block flex h-full min-h-0 flex-col font-mono text-xs">
      {content.truncated && <p className={`${hint} px-2 py-1`}>File truncated; showing the first part only.</p>}
      <div className="min-h-0 flex-1">
        <VirtualRows
          rows={numbered}
          text={(row) => row.text}
          width={width}
          render={(row) => (
            <div className="flex h-full items-center whitespace-pre" style={{ height: `${String(DIFF_ROW_HEIGHT)}px` }}>
              <span data-page-find-ignore="" className="w-12 shrink-0 select-none pr-2 text-right text-dim tabular-nums">{row.number}</span>
              <CodeText text={row.text} tokens={tokens?.[row.number - 1]} />
            </div>
          )}
        />
      </div>
    </div>
  );
}

function DiffBody({ questId, path, change, live, settings, onRevertHunk, range }: Omit<Props, "vcs" | "onSettings" | "onRevertFile">) {
  const [comment, setComment] = useState<LineSelection | null>(null);
  const options = { from: change?.from ?? null, context: settings.context, ignoreWhitespace: settings.ignoreWhitespace, range };
  const diff = useWorkdirDiff(questId, path, options, live);
  if (diff.isError) return <p className={`${errorText} p-3`}>{problemsOf(diff.error).join("\n")}</p>;
  if (!diff.data) return <div className={`${hint} p-3`}><LoadingIndicator label="Loading diff…" /></div>;
  const revertHunk = onRevertHunk && !settings.ignoreWhitespace ? (hunk: DiffHunk) => onRevertHunk(hunk, settings.context) : undefined;
  return <><DiffView patch={diff.data} mode={settings.mode} onRevertHunk={revertHunk} onComment={setComment} className="h-full" />
    {comment && <LineComment id={questId} path={path} selection={comment} range={range} onClose={() => setComment(null)} />}</>;
}

function FileBody({ questId, path, rev, range }: { questId: string; path: string; rev: ContentRev; range?: string | undefined }) {
  const file = useWorkdirFile(questId, path, rev, range);
  if (file.isError) return <p className={`${errorText} p-3`}>{problemsOf(file.error).join("\n")}</p>;
  if (!file.data) return <div className={`${hint} p-3`}><LoadingIndicator label="Loading file…" /></div>;
  return <ContentView content={file.data} />;
}

function CopyPath({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button type="button" className={iconButton} onClick={() => void copy()}>
      <ActionLabel icon={copied ? "check" : "copy"} label={copied ? "Path copied" : "Copy path"} />
    </button>
  );
}

export function FilePane(props: Props) {
  const { path, change, vcs, settings, onSettings, onRevertFile } = props;
  const view = vcs ? settings.view : "file";
  const mark = change ? KIND_MARK[change.kind] : null;
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-1.5">
        {mark && <span className={`font-mono text-xs font-semibold ${mark.tone}`} title={change?.kind}>{mark.letter}</span>}
        <span className={`${meta} min-w-0 flex-1 truncate text-fg`} title={path}>
          {change?.from ? `${change.from} → ${path}` : path}
        </span>
        <CopyPath path={path} />
        <FileTools id={props.questId} path={path} range={props.range} readOnly={props.readOnly === true} vcs={vcs} />
        {onRevertFile && change && (
          <button type="button" className={iconButton} onClick={onRevertFile}>
            <ActionLabel icon="reset" label="Revert file" />
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 px-2 py-1.5">
        {vcs && <Segmented label="Show" value={settings.view} options={[["diff", "Diff"], ["file", "File"]]} onChange={(next) => onSettings({ ...settings, view: next })} />}
        {view === "diff" ? <DiffControls settings={settings} onSettings={onSettings} /> : vcs && <Segmented label="Version" value={settings.rev} options={REVS} onChange={(rev) => onSettings({ ...settings, rev })} />}
      </div>
      <div className="min-h-0 flex-1 border-t border-line">
        {view === "diff" ? <DiffBody key={props.range ?? "work"} {...props} /> : <FileBody questId={props.questId} path={path} rev={vcs ? settings.rev : "work"} range={props.range} />}
      </div>
    </div>
  );
}
