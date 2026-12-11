import { type ReactNode, useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { problemsOf } from "../../api";
import { errorText, field, hint, iconButton, num, tab, tabOff, tabOn, tabs } from "../../ui";
import { type ChangesView, type DiffHunk, type FileChange, workdirApi } from "../../workdir-api";
import { Dropdown } from "../Dropdown";
import { ActionLabel } from "../Icon";
import { LoadingIndicator } from "../EmptyState";
import { FilePane, DEFAULT_PANE, type PaneSettings } from "./FilePane";
import { FileTree } from "./FileTree";
import { RevertDialog, type RevertRequest } from "./RevertDialog";
import { browseRows, changedRows, type TreeRow } from "./tree-model";
import { UndoBanner, type Restored } from "./UndoBanner";
import { useRefreshWorkdir, useWorkdirChanges, useWorkdirListings } from "./use-workdir";
import { useWorkdirWatch, watchDirectories } from "./workdir-live";
import { WorkspaceLayout } from "./WorkspaceLayout";
import "./workspace.css";

export type TreeMode = "changed" | "all";

interface Props {
  questId: string;
  live: boolean;
  initialPath?: string | null | undefined;
  header: ReactNode;
  children: ReactNode;
}

const EMPTY: readonly FileChange[] = [];

function toggled(set: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

function useTree(questId: string, files: readonly FileChange[], mode: TreeMode) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const dirs = useMemo(() => ["", ...expanded], [expanded]);
  const listings = useWorkdirListings(questId, dirs, mode === "all");
  const rows = useMemo(
    () => (mode === "changed" ? changedRows(files, collapsed) : browseRows({ listings: listings.listings, expanded, files })),
    [mode, files, collapsed, listings.listings, expanded],
  );
  const toggle = useCallback((path: string) => {
    if (mode === "changed") setCollapsed((current) => toggled(current, path));
    else setExpanded((current) => toggled(current, path));
  }, [mode]);
  return { rows, toggle, truncated: listings.truncated, dirs };
}

function summaryOf(changes: ChangesView | undefined): { files: number; added: number; deleted: number } | null {
  if (!changes?.available || !changes.vcs) return null;
  return changes.files.reduce((sum, file) => ({ files: sum.files + 1, added: sum.added + file.added, deleted: sum.deleted + file.deleted }), { files: 0, added: 0, deleted: 0 });
}

function revertOf(row: TreeRow, files: readonly FileChange[]): RevertRequest {
  const prefix = `${row.path}/`;
  const picked = row.dir ? files.filter((file) => file.path.startsWith(prefix)) : files.filter((file) => file.path === row.path);
  return { title: row.dir ? `Revert ${row.path}/` : `Revert ${row.name}`, files: picked.map((file) => ({ path: file.path, from: file.from })) };
}

function Summary({ changes }: { changes: ChangesView }) {
  const summary = summaryOf(changes);
  if (!summary) return null;
  return (
    <span className={`${num} text-xs text-muted`}>
      {summary.files} changed <span className="text-ok">+{summary.added}</span> <span className="text-bad">−{summary.deleted}</span>
    </span>
  );
}

function useBrowser(questId: string, live: boolean, initialPath: string | null) {
  const [path, onPath] = useState<string | null>(initialPath || null);
  const [range, setRange] = useState("");
  const ranges = useQuery({ queryKey: ["workdir", questId, "ranges"], queryFn: () => workdirApi.ranges(questId) });
  const changes = useWorkdirChanges(questId, live, range || undefined);
  const vcs = changes.data?.available === true && changes.data.vcs;
  const files = changes.data?.available && changes.data.vcs ? changes.data.files : EMPTY;
  const [chosenMode, setMode] = useState<TreeMode>("changed");
  const readOnly = changes.data?.available === true && changes.data.readOnly;
  const preferredMode = vcs ? chosenMode : "all";
  const mode: TreeMode = readOnly ? "changed" : preferredMode;
  const tree = useTree(questId, files, mode);
  const dirs = useMemo(() => [...new Set([...tree.dirs, ...watchDirectories(files.map((file) => file.path)), ...(path ? watchDirectories([path]) : [])])].slice(0, 64), [tree.dirs, files, path]);
  useWorkdirWatch(questId, dirs, changes.data?.available === true && !readOnly);
  const [settings, setSettings] = useState<PaneSettings>(DEFAULT_PANE);
  const [revert, setRevert] = useState<RevertRequest | null>(null);
  const [restored, setRestored] = useState<Restored | null>(null);
  const refresh = useRefreshWorkdir(questId);
  const change = useMemo(() => files.find((file) => file.path === path) ?? null, [files, path]);
  const select = useCallback((row: TreeRow) => (row.dir ? tree.toggle(row.path) : onPath(row.path)), [tree, onPath]);
  const revertHunk = useCallback((hunk: DiffHunk, context: number) => {
    if (!change) return;
    setRevert({ title: "Revert hunk", files: [{ path: change.path, from: change.from }], hunks: [hunk.id], context });
  }, [change]);
  return { questId, live, path, onPath, range, setRange, ranges, changes, vcs, files, mode, setMode, readOnly, tree, settings, setSettings, revert, setRevert, restored, setRestored, refresh, change, select, revertHunk };
}

type Browser = ReturnType<typeof useBrowser>;

function Explorer({ browser: b }: { browser: Browser }) {
  const [search, setSearch] = useState("");
  const rows = useMemo(() => {
    if (!search.trim()) return b.tree.rows;
    const query = search.trim().toLocaleLowerCase();
    const candidates = b.mode === "changed" ? changedRows(b.files, new Set()) : b.tree.rows;
    return candidates.filter((row) => row.path.toLocaleLowerCase().includes(query));
  }, [b.tree.rows, b.mode, b.files, search]);
  return <div className="flex h-full min-h-0 flex-col">
    <div className="flex flex-col gap-2 border-b border-line p-2">
      <input className={`${field} w-full min-w-0`} aria-label="Search files" placeholder="Search files…" value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
      <div className="flex flex-wrap items-center gap-1">
        {b.vcs && !b.readOnly && (
          <div className={tabs} role="group" aria-label="Tree">
            {([["changed", "Changed"], ["all", "All files"]] as const).map(([key, text]) => (
              <button key={key} type="button" aria-pressed={b.mode === key} className={`${tab} ${b.mode === key ? tabOn : tabOff}`} onClick={() => b.setMode(key)}>{text}</button>
            ))}
          </div>
        )}
        <button type="button" className={iconButton} onClick={() => void b.refresh()}><ActionLabel icon="refresh" label="Refresh files" busy={b.changes.isFetching} /></button>
      </div>
      {b.vcs && <Dropdown label="Compare changes" className="w-full" value={b.range}
        options={[{ value: "", label: "Whole quest" }, ...(b.ranges.data?.ranges ?? []).map((item) => ({ value: item.id, label: `${item.stepId} · ${new Date(item.at).toLocaleTimeString()} (saved)` }))]}
        onChange={(next) => { b.setRange(next); b.onPath(null); }} />}
      {b.changes.data && <Summary changes={b.changes.data} />}
      {b.readOnly && <span className={hint}>Read-only saved changes{b.range ? " · excludes unsaved edits" : " · worktree unavailable"}</span>}
    </div>
    <ExplorerBody browser={b} rows={rows} />
  </div>;
}

function ExplorerBody({ browser: b, rows }: { browser: Browser; rows: readonly TreeRow[] }) {
  if (b.changes.isError) return <div className="p-2"><p className={errorText}>{problemsOf(b.changes.error).join("\n")}</p>{b.range && <button type="button" className={iconButton} onClick={() => b.setRange("")}>Back to whole quest</button>}</div>;
  if (!b.changes.data) return <div className={`${hint} p-2`}><LoadingIndicator label="Loading worktree…" /></div>;
  if (!b.changes.data.available) return <p className={`${hint} p-2`}>This quest has no worktree on disk.</p>;
  return <>
    {b.changes.data.vcs && b.changes.data.truncated && <p className={`${hint} p-2`}>List truncated.</p>}
    {rows.length === 0 ? <p className={`${hint} p-3`}>No matching files.</p> :
      <FileTree rows={rows} selected={b.path} onSelect={b.select} onRevert={b.vcs && !b.readOnly ? (row) => b.setRevert(revertOf(row, b.files)) : undefined} className="min-h-0 flex-1" />}
  </>;
}

function Preview({ browser: b }: { browser: Browser }) {
  if (b.path === null || b.changes.isError || !b.changes.data?.available) return null;
  return <FilePane key={`${b.path}/${b.range}`} questId={b.questId} path={b.path} change={b.change} vcs={b.vcs} live={b.live}
    range={b.range || undefined} readOnly={b.readOnly} settings={b.settings} onSettings={b.setSettings}
    onRevertFile={b.change && !b.readOnly ? () => { if (b.change) b.setRevert({ title: `Revert ${b.path}`, files: [{ path: b.change.path, from: b.change.from }] }); } : undefined}
    onRevertHunk={b.change && !b.readOnly ? b.revertHunk : undefined} />;
}

export function WorkdirBrowser({ questId, live, initialPath = null, header, children }: Props) {
  const b = useBrowser(questId, live, initialPath);
  const [open, setOpen] = useState(true);
  const toolbar = <div className="flex shrink-0 items-center justify-end gap-2 p-2">
    {b.restored && !b.readOnly && <UndoBanner questId={questId} restored={b.restored} onDismiss={() => b.setRestored(null)} />}
    <button type="button" className={iconButton} aria-pressed={open} onClick={() => setOpen(!open)}><ActionLabel icon="folder" label={open ? "Hide file explorer" : "Show file explorer"} /></button>
  </div>;
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <WorkspaceLayout header={<div className="flex min-w-0 items-start gap-2"><div className="min-w-0 flex-1">{header}</div>{toolbar}</div>} viewer={b.path !== null && <Preview browser={b} />} explorer={open && <Explorer browser={b} />} onCloseViewer={() => b.onPath(null)}>
      {children}
    </WorkspaceLayout>
    {b.revert && <RevertDialog questId={questId} request={b.revert} onClose={() => b.setRevert(null)}
      onDone={(result) => { b.setRevert(null); b.setRestored({ snapshot: result.snapshot, paths: result.paths }); }} />}
  </div>;
}
