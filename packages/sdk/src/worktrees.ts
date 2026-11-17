export interface WorktreeListItem {
  dir: string;
  branch: string | null;
  head: string;
  current: boolean;
  usedBy: string | null;
}

export interface ParsedWorktreeLine {
  index: number;
  current: boolean;
  name: string;
  branch: string;
  usedBy: string | null;
}

function baseName(path: string): string {
  const parts = path.split("/").filter((p) => p !== "");
  return parts[parts.length - 1] ?? path;
}

export function formatWorktreeList(items: WorktreeListItem[]): string {
  if (items.length === 0) return "no worktrees";
  return items
    .map((w, i) => {
      const used = w.usedBy === null ? "" : ` (used by ${w.usedBy.slice(0, 8)})`;
      return `${String(i + 1)}. ${w.current ? "*" : "-"} ${baseName(w.dir)} (${w.branch ?? "detached"})${used}`;
    })
    .join("\n");
}

const LINE = /^(\d+)\. ([*-]) (\S+) \((\S+)\)(?: \(used by ([0-9a-f]+)\))?$/;

export function parseWorktreeList(text: string): ParsedWorktreeLine[] {
  return text.split("\n").flatMap((line) => {
    const m = LINE.exec(line);
    if (m === null) return [];
    return [{ index: Number(m[1]) - 1, current: m[2] === "*", name: m[3] ?? "", branch: m[4] ?? "", usedBy: m[5] ?? null }];
  });
}
