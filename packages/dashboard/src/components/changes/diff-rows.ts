import type { DiffHunk, DiffLine } from "../../workdir-api";

export type UnifiedRow = { kind: "hunk"; hunk: DiffHunk } | { kind: "line"; hunk: string; line: DiffLine };

export type SplitRow =
  | { kind: "hunk"; hunk: DiffHunk }
  | { kind: "pair"; hunk: string; left: DiffLine | null; right: DiffLine | null };

export function unifiedRows(hunks: readonly DiffHunk[]): UnifiedRow[] {
  return hunks.flatMap((hunk): UnifiedRow[] => [{ kind: "hunk", hunk }, ...hunk.lines.map((line): UnifiedRow => ({ kind: "line", hunk: hunk.id, line }))]);
}

function pairHunk(hunk: DiffHunk): SplitRow[] {
  const rows: SplitRow[] = [{ kind: "hunk", hunk }];
  let dels: DiffLine[] = [];
  let adds: DiffLine[] = [];
  const flush = () => {
    for (let index = 0; index < Math.max(dels.length, adds.length); index += 1) {
      rows.push({ kind: "pair", hunk: hunk.id, left: dels[index] ?? null, right: adds[index] ?? null });
    }
    dels = [];
    adds = [];
  };
  for (const line of hunk.lines) {
    if (line.kind === "del") {
      if (adds.length > 0) flush();
      dels.push(line);
    } else if (line.kind === "add") {
      adds.push(line);
    } else {
      flush();
      rows.push({ kind: "pair", hunk: hunk.id, left: line, right: line });
    }
  }
  flush();
  return rows;
}

export function splitRows(hunks: readonly DiffHunk[]): SplitRow[] {
  return hunks.flatMap(pairHunk);
}

export function unifiedText(row: UnifiedRow): string {
  return row.kind === "hunk" ? row.hunk.header : row.line.text;
}

export function splitText(row: SplitRow): string {
  if (row.kind === "hunk") return row.hunk.header;
  if (row.left === row.right) return row.left?.text ?? "";
  return [row.left?.text ?? "", row.right?.text ?? ""].join("\n");
}

export function diffStats(hunks: readonly DiffHunk[]): { added: number; deleted: number } {
  let added = 0;
  let deleted = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.kind === "add") added += 1;
      if (line.kind === "del") deleted += 1;
    }
  }
  return { added, deleted };
}
