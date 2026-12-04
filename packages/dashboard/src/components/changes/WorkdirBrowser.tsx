import { type ReactNode, useCallback, useMemo, useState } from "react";
import { problemsOf } from "../../api";
import { errorText, hint, iconButton, num, tab, tabOff, tabOn, tabs } from "../../ui";
import type { ChangesView, DiffHunk, FileChange } from "../../workdir-api";
import { ActionLabel } from "../Icon";
import { FilePane, DEFAULT_PANE, type PaneSettings } from "./FilePane";
import { FileTree } from "./FileTree";
import { RevertDialog, type RevertRequest } from "./RevertDialog";
import { browseRows, changedRows, type TreeRow } from "./tree-model";
import { UndoBanner, type Restored } from "./UndoBanner";
import { useRefreshWorkdir, useWorkdirChanges, useWorkdirListings } from "./use-workdir";

export type TreeMode = "changed" | "all";

interface Props {
  questId: string;
  live: boolean;
  path: string | null;
  onPath: (path: string | null) => void;
  layout: "panel" | "page";
  actions?: ReactNode;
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
  return { rows, toggle, truncated: listings.truncated };
}

export function summaryOf(changes: ChangesView | undefined): { files: number; added: number; deleted: number } | null {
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

export function WorkdirBrowser({ questId, live, path, onPath, layout, actions }: Props) {
  const changes = useWorkdirChanges(questId, live);
  const vcs = changes.data?.available === true && changes.data.vcs;
  const files = changes.data?.available && changes.data.vcs ? changes.data.files : EMPTY;
  const [chosenMode, setMode] = useState<TreeMode>("changed");
  const mode: TreeMode = vcs ? chosenMode : "all";
  const tree = useTree(questId, files, mode);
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
  if (changes.isError) return <p className={errorText}>{problemsOf(changes.error).join("\n")}</p>;
  if (!changes.data) return <p className={hint}>Loading worktree…</p>;
  if (!changes.data.available) return <p className={hint}>This quest has no worktree on disk.</p>;
  const height = layout === "panel" ? "h-[32rem]" : "h-[calc(100vh-12rem)] min-h-96";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {vcs && (
          <div className={tabs} role="group" aria-label="Tree">
            {([["changed", "Changed"], ["all", "All files"]] as const).map(([key, text]) => (
              <button key={key} type="button" aria-pressed={mode === key} className={`${tab} ${mode === key ? tabOn : tabOff}`} onClick={() => setMode(key)}>{text}</button>
            ))}
          </div>
        )}
        <Summary changes={changes.data} />
        {changes.data.available && changes.data.vcs && changes.data.truncated && <span className={hint}>List truncated.</span>}
        <span className="flex-1" />
        <button type="button" className={iconButton} onClick={() => void refresh()}>
          <ActionLabel icon="refresh" label="Refresh files" busy={changes.isFetching} />
        </button>
        {actions}
      </div>
      {restored && <UndoBanner questId={questId} restored={restored} onDismiss={() => setRestored(null)} />}
      <div className={`grid min-h-0 grid-cols-1 border border-line md:grid-cols-[minmax(14rem,20rem)_1fr] ${height}`}>
        <div className="min-h-0 border-b border-line md:border-r md:border-b-0">
          {tree.rows.length === 0 ? (
            <p className={`${hint} p-3`}>{mode === "changed" ? "No changes yet." : "Empty folder."}</p>
          ) : (
            <FileTree rows={tree.rows} selected={path} onSelect={select} onRevert={vcs ? (row) => setRevert(revertOf(row, files)) : undefined} className="h-full" />
          )}
        </div>
        <div className="min-h-0 min-w-0">
          {path === null ? (
            <p className={`${hint} p-3`}>Select a file to see its changes.</p>
          ) : (
            <FilePane
              key={path}
              questId={questId}
              path={path}
              change={change}
              vcs={vcs}
              live={live}
              settings={settings}
              onSettings={setSettings}
              onRevertFile={change ? () => setRevert({ title: `Revert ${path}`, files: [{ path: change.path, from: change.from }] }) : undefined}
              onRevertHunk={change ? revertHunk : undefined}
            />
          )}
        </div>
      </div>
      {revert && (
        <RevertDialog
          questId={questId}
          request={revert}
          onClose={() => setRevert(null)}
          onDone={(result) => { setRevert(null); setRestored({ snapshot: result.snapshot, paths: result.paths }); }}
        />
      )}
    </div>
  );
}
