import { type ReactNode, useMemo } from "react";
import { hint, iconButton } from "../../ui";
import type { DiffHunk, DiffLine, FilePatch } from "../../workdir-api";
import { ActionLabel } from "../Icon";
import { type SplitRow, splitRows, splitText, type UnifiedRow, unifiedRows, unifiedText } from "./diff-rows";
import { CodeText, languageFor } from "./highlight";
import { useVirtualRows } from "./virtual-find";

export const DIFF_ROW_HEIGHT = 20;

export type DiffMode = "unified" | "split";

interface Props {
  patch: FilePatch;
  mode: DiffMode;
  onRevertHunk?: ((hunk: DiffHunk) => void) | undefined;
  className?: string;
}

const lineTone: Record<DiffLine["kind"], string> = {
  add: "bg-ok/10",
  del: "bg-bad/10",
  context: "",
  meta: "text-dim italic",
};

const sign: Record<DiffLine["kind"], string> = { add: "+", del: "−", context: " ", meta: " " };

const gutter = "w-12 shrink-0 select-none pr-2 text-right text-dim tabular-nums";

function lineNumber(value: number | null): string {
  return value === null ? "" : String(value);
}

function HunkHeader({ hunk, onRevert }: { hunk: DiffHunk; onRevert: Props["onRevertHunk"] }) {
  return (
    <div className="flex h-full items-center gap-2 bg-accent/8 px-2 text-dim">
      <span className="min-w-0 flex-1 truncate">{hunk.header}</span>
      {onRevert && (
        <button type="button" data-page-find-ignore="" className={iconButton} onClick={() => onRevert(hunk)}>
          <ActionLabel icon="reset" label="Revert hunk" showLabel />
        </button>
      )}
    </div>
  );
}

function UnifiedLine({ line, language }: { line: DiffLine; language: string }) {
  return (
    <div className={`flex h-full items-center whitespace-pre ${lineTone[line.kind]}`}>
      <span data-page-find-ignore="" className={gutter}>{lineNumber(line.old)}</span>
      <span data-page-find-ignore="" className={gutter}>{lineNumber(line.new)}</span>
      <span data-page-find-ignore="" className="w-4 shrink-0 select-none text-center text-dim">{sign[line.kind]}</span>
      <span className="pr-4">{line.kind === "meta" ? line.text : <CodeText text={line.text} language={language} />}</span>
    </div>
  );
}

function Half({ line, side, language }: { line: DiffLine | null; side: "old" | "new"; language: string }) {
  if (!line) return <div className="h-full w-1/2 min-w-0 bg-panel-2/40" />;
  return (
    <div className={`flex h-full w-1/2 min-w-0 items-center overflow-hidden whitespace-pre ${lineTone[line.kind]}`}>
      <span data-page-find-ignore="" className={gutter}>{lineNumber(side === "old" ? line.old : line.new)}</span>
      <span className="min-w-0 pr-2">{line.kind === "meta" ? line.text : <CodeText text={line.text} language={language} />}</span>
    </div>
  );
}

function renderUnified(row: UnifiedRow, language: string, onRevert: Props["onRevertHunk"]) {
  return row.kind === "hunk" ? <HunkHeader hunk={row.hunk} onRevert={onRevert} /> : <UnifiedLine line={row.line} language={language} />;
}

function renderSplit(row: SplitRow, language: string, onRevert: Props["onRevertHunk"]) {
  if (row.kind === "hunk") return <HunkHeader hunk={row.hunk} onRevert={onRevert} />;
  return (
    <div className="flex h-full divide-x divide-line">
      <Half line={row.left} side="old" language={language} />
      <Half line={row.right} side="new" language={language} />
    </div>
  );
}

function widest(patch: FilePatch): number {
  let max = 0;
  for (const hunk of patch.hunks) for (const line of hunk.lines) max = Math.max(max, line.text.length);
  return max;
}

export function VirtualRows<T>({ rows, text, render, width }: { rows: readonly T[]; text: (row: T) => string; render: (row: T) => ReactNode; width: string }) {
  const { ref, virtualizer } = useVirtualRows(rows, text, DIFF_ROW_HEIGHT);
  return (
    <div ref={ref} className="h-full overflow-auto overscroll-contain">
      <div className="relative" style={{ height: `${String(virtualizer.getTotalSize())}px`, minWidth: width }}>
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index];
          if (row === undefined) return null;
          return (
            <div
              key={item.key}
              data-find-document={String(item.index)}
              className="absolute top-0 left-0 w-full"
              style={{ height: `${String(DIFF_ROW_HEIGHT)}px`, transform: `translateY(${String(item.start)}px)` }}
            >
              {render(row)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DiffView({ patch, mode, onRevertHunk, className = "" }: Props) {
  const lines = useMemo(() => patch.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0), [patch]);
  const language = languageFor(patch.path, lines);
  const unified = useMemo(() => (mode === "unified" ? unifiedRows(patch.hunks) : []), [patch, mode]);
  const split = useMemo(() => (mode === "split" ? splitRows(patch.hunks) : []), [patch, mode]);
  const width = mode === "unified" ? `calc(${String(widest(patch))}ch + 8rem)` : "100%";
  if (patch.binary) return <p className={`${hint} p-3`}>Binary file; no text diff.</p>;
  if (patch.hunks.length === 0) return <p className={`${hint} p-3`}>No differences.</p>;
  return (
    <div className={`log-block flex min-h-0 flex-col font-mono text-xs ${className}`}>
      {patch.truncated && <p className={`${hint} px-2 py-1`}>Diff truncated; showing the first lines only.</p>}
      <div className="min-h-0 flex-1">
        {mode === "unified" ? (
          <VirtualRows key="unified" rows={unified} text={unifiedText} render={(row) => renderUnified(row, language, onRevertHunk)} width={width} />
        ) : (
          <VirtualRows key="split" rows={split} text={splitText} render={(row) => renderSplit(row, language, onRevertHunk)} width={width} />
        )}
      </div>
    </div>
  );
}
