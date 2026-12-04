import { iconButton, num } from "../../ui";
import { ActionLabel, Icon } from "../Icon";
import { KIND_MARK, type TreeRow } from "./tree-model";
import { useVirtualRows } from "./virtual-find";

export const TREE_ROW_HEIGHT = 26;

interface Props {
  rows: readonly TreeRow[];
  selected: string | null;
  onSelect: (row: TreeRow) => void;
  onRevert?: ((row: TreeRow) => void) | undefined;
  className?: string;
}

const rowText = (row: TreeRow) => row.name;

function Mark({ row }: { row: TreeRow }) {
  if (row.change) {
    const mark = KIND_MARK[row.change.kind];
    return <span data-page-find-ignore="" className={`w-3 text-center font-mono text-xs font-semibold ${mark.tone}`} title={row.change.kind}>{mark.letter}</span>;
  }
  if (row.rollup) return <span data-page-find-ignore="" className="w-3 text-center text-xs text-warn" title={`${String(row.rollup.files)} changed`}>•</span>;
  return <span className="w-3" />;
}

function Stats({ row }: { row: TreeRow }) {
  const stats = row.change ?? row.rollup;
  if (!stats || (stats.added === 0 && stats.deleted === 0)) return null;
  return (
    <span data-page-find-ignore="" className={`${num} shrink-0 text-xs`}>
      {stats.added > 0 && <span className="text-ok">+{stats.added}</span>} {stats.deleted > 0 && <span className="text-bad">−{stats.deleted}</span>}
    </span>
  );
}

function Row({ row, index, selected, onSelect, onRevert }: { row: TreeRow; index: number; selected: boolean; onSelect: Props["onSelect"]; onRevert: Props["onRevert"] }) {
  const tone = row.change?.kind === "deleted" ? "line-through text-dim" : row.ignored ? "text-dim" : "text-fg";
  const glyph = row.open ? "folderOpen" : "folder";
  return (
    <div className={`group flex h-full items-center gap-1.5 pr-2 ${selected ? "bg-accent/12" : "hover:bg-panel-2"}`} style={{ paddingLeft: `${String(row.depth * 14 + 6)}px` }}>
      <button
        type="button"
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
        aria-expanded={row.dir ? row.open : undefined}
        aria-current={selected ? "true" : undefined}
        onClick={() => onSelect(row)}
      >
        {row.dir ? <Icon name={glyph} className="text-muted" /> : <Icon name="file" className="text-dim" />}
        <span data-find-document={String(index)} className={`truncate ${tone}`}>{row.name}</span>
      </button>
      <Stats row={row} />
      {onRevert && (row.change || row.rollup) && (
        <button type="button" data-page-find-ignore="" className={`${iconButton} opacity-0 group-hover:opacity-100 focus-visible:opacity-100`} onClick={() => onRevert(row)}>
          <ActionLabel icon="reset" label={`Revert ${row.path}`} />
        </button>
      )}
      <Mark row={row} />
    </div>
  );
}

export function FileTree({ rows, selected, onSelect, onRevert, className = "" }: Props) {
  const { ref, virtualizer } = useVirtualRows(rows, rowText, TREE_ROW_HEIGHT);
  return (
    <div ref={ref} role="tree" aria-label="Worktree files" className={`overflow-auto overscroll-contain text-sm ${className}`}>
      <div className="relative w-full" style={{ height: `${String(virtualizer.getTotalSize())}px` }}>
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index];
          if (!row) return null;
          return (
            <div
              key={row.path}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-selected={row.path === selected}
              className="absolute top-0 left-0 w-full"
              style={{ height: `${String(TREE_ROW_HEIGHT)}px`, transform: `translateY(${String(item.start)}px)` }}
            >
              <Row row={row} index={item.index} selected={row.path === selected} onSelect={onSelect} onRevert={onRevert} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
