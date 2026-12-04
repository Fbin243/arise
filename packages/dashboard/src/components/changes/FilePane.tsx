import { useMemo, useState } from "react";
import { problemsOf } from "../../api";
import { errorText, field, hint, iconButton, meta, tab, tabOff, tabOn, tabs } from "../../ui";
import type { ContentRev, DiffHunk, FileChange, FileContent } from "../../workdir-api";
import { ActionLabel } from "../Icon";
import { DIFF_ROW_HEIGHT, DiffView, type DiffMode, VirtualRows } from "./DiffView";
import { CodeText, languageFor } from "./highlight";
import { KIND_MARK } from "./tree-model";
import { useWorkdirDiff, useWorkdirFile } from "./use-workdir";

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

const REVS: readonly [ContentRev, string][] = [["work", "Working"], ["head", "Saved"], ["base", "Base"]];

function DiffControls({ settings, onSettings }: { settings: PaneSettings; onSettings: Props["onSettings"] }) {
  return (
    <>
      <Segmented label="Diff layout" value={settings.mode} options={[["unified", "Unified"], ["split", "Split"]]} onChange={(mode) => onSettings({ ...settings, mode })} />
      <select aria-label="Context lines" className={`${field} w-auto`} value={settings.context} onChange={(event) => onSettings({ ...settings, context: Number(event.currentTarget.value) })}>
        {[0, 3, 10, 25, 50].map((lines) => <option key={lines} value={lines}>{lines} lines</option>)}
      </select>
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
              <span className="w-12 shrink-0 select-none pr-2 text-right text-dim tabular-nums">{row.number}</span>
              <CodeText text={row.text} language={language} />
            </div>
          )}
        />
      </div>
    </div>
  );
}

function DiffBody({ questId, path, change, live, settings, onRevertHunk }: Omit<Props, "vcs" | "onSettings" | "onRevertFile">) {
  const options = { from: change?.from ?? null, context: settings.context, ignoreWhitespace: settings.ignoreWhitespace };
  const diff = useWorkdirDiff(questId, path, options, live);
  if (diff.isError) return <p className={`${errorText} p-3`}>{problemsOf(diff.error).join("\n")}</p>;
  if (!diff.data) return <p className={`${hint} p-3`}>Loading diff…</p>;
  const revertHunk = onRevertHunk && !settings.ignoreWhitespace ? (hunk: DiffHunk) => onRevertHunk(hunk, settings.context) : undefined;
  return <DiffView patch={diff.data} mode={settings.mode} onRevertHunk={revertHunk} className="h-full" />;
}

function FileBody({ questId, path, rev }: { questId: string; path: string; rev: ContentRev }) {
  const file = useWorkdirFile(questId, path, rev);
  if (file.isError) return <p className={`${errorText} p-3`}>{problemsOf(file.error).join("\n")}</p>;
  if (!file.data) return <p className={`${hint} p-3`}>Loading file…</p>;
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
        {onRevertFile && change && (
          <button type="button" className={iconButton} onClick={onRevertFile}>
            <ActionLabel icon="reset" label="Revert file" showLabel />
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 px-2 py-1.5">
        {vcs && <Segmented label="Show" value={settings.view} options={[["diff", "Diff"], ["file", "File"]]} onChange={(next) => onSettings({ ...settings, view: next })} />}
        {view === "diff" ? <DiffControls settings={settings} onSettings={onSettings} /> : vcs && <Segmented label="Version" value={settings.rev} options={REVS} onChange={(rev) => onSettings({ ...settings, rev })} />}
      </div>
      <div className="min-h-0 flex-1 border-t border-line">
        {view === "diff" ? <DiffBody {...props} /> : <FileBody questId={props.questId} path={path} rev={vcs ? settings.rev : "work"} />}
      </div>
    </div>
  );
}
