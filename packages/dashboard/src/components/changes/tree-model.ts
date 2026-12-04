import type { FileChange, TreeEntry } from "../../workdir-api";

export interface Rollup {
  files: number;
  added: number;
  deleted: number;
}

export interface TreeRow {
  path: string;
  name: string;
  depth: number;
  dir: boolean;
  open: boolean;
  change: FileChange | null;
  rollup: Rollup | null;
  ignored: boolean;
}

interface Node {
  name: string;
  path: string;
  dir: boolean;
  change: FileChange | null;
  children: Map<string, Node>;
}

export function parentOf(path: string): string {
  const at = path.lastIndexOf("/");
  return at < 0 ? "" : path.slice(0, at);
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function rollupsOf(files: readonly FileChange[]): Map<string, Rollup> {
  const out = new Map<string, Rollup>();
  for (const file of files) {
    let dir = parentOf(file.path);
    for (;;) {
      const current = out.get(dir) ?? { files: 0, added: 0, deleted: 0 };
      out.set(dir, { files: current.files + 1, added: current.added + file.added, deleted: current.deleted + file.deleted });
      if (dir === "") break;
      dir = parentOf(dir);
    }
  }
  return out;
}

function child(node: Node, name: string, path: string): Node {
  const known = node.children.get(name);
  if (known) return known;
  const created: Node = { name, path, dir: true, change: null, children: new Map() };
  node.children.set(name, created);
  return created;
}

function buildTree(files: readonly FileChange[]): Node {
  const root: Node = { name: "", path: "", dir: true, change: null, children: new Map() };
  for (const file of files) {
    const parts = file.path.split("/");
    let node = root;
    for (const [index, part] of parts.entries()) {
      const path = parts.slice(0, index + 1).join("/");
      node = child(node, part, path);
      if (index === parts.length - 1) {
        node.dir = false;
        node.change = file;
      }
    }
  }
  return root;
}

function byKind(a: { dir: boolean; name: string }, b: { dir: boolean; name: string }): number {
  if (a.dir !== b.dir) return a.dir ? -1 : 1;
  return a.name.localeCompare(b.name);
}

export function changedRows(files: readonly FileChange[], collapsed: ReadonlySet<string>): TreeRow[] {
  const rollups = rollupsOf(files);
  const rows: TreeRow[] = [];
  const walk = (node: Node, depth: number) => {
    for (const next of [...node.children.values()].sort(byKind)) {
      const open = next.dir && !collapsed.has(next.path);
      rows.push({
        path: next.path, name: next.name, depth, dir: next.dir, open, change: next.change,
        rollup: next.dir ? rollups.get(next.path) ?? null : null, ignored: false,
      });
      if (open) walk(next, depth + 1);
    }
  };
  walk(buildTree(files), 0);
  return rows;
}

export interface BrowseState {
  listings: ReadonlyMap<string, readonly TreeEntry[]>;
  expanded: ReadonlySet<string>;
  files: readonly FileChange[];
}

function entriesOf(dir: string, listed: readonly TreeEntry[], changes: ReadonlyMap<string, FileChange>, rollups: ReadonlyMap<string, Rollup>) {
  const present = new Set(listed.map((entry) => entry.path));
  const gone = [...changes.values()].filter((file) => parentOf(file.path) === dir && !present.has(file.path));
  const missingDirs = [...rollups.keys()].filter((path) => path !== "" && parentOf(path) === dir && !present.has(path));
  return [
    ...listed.map((entry) => ({ name: entry.name, path: entry.path, dir: entry.type === "dir", ignored: entry.ignored })),
    ...gone.map((file) => ({ name: nameOf(file.path), path: file.path, dir: false, ignored: false })),
    ...missingDirs.map((path) => ({ name: nameOf(path), path, dir: true, ignored: false })),
  ].sort(byKind);
}

export function browseRows(state: BrowseState): TreeRow[] {
  const changes = new Map(state.files.map((file) => [file.path, file]));
  const rollups = rollupsOf(state.files);
  const rows: TreeRow[] = [];
  const walk = (dir: string, depth: number) => {
    for (const entry of entriesOf(dir, state.listings.get(dir) ?? [], changes, rollups)) {
      const open = entry.dir && state.expanded.has(entry.path);
      rows.push({
        path: entry.path, name: entry.name, depth, dir: entry.dir, open, change: changes.get(entry.path) ?? null,
        rollup: entry.dir ? rollups.get(entry.path) ?? null : null, ignored: entry.ignored,
      });
      if (open) walk(entry.path, depth + 1);
    }
  };
  walk("", 0);
  return rows;
}

export const KIND_MARK: Record<FileChange["kind"], { letter: string; tone: string }> = {
  added: { letter: "A", tone: "text-ok" },
  untracked: { letter: "U", tone: "text-ok" },
  modified: { letter: "M", tone: "text-warn" },
  renamed: { letter: "R", tone: "text-warn" },
  typechange: { letter: "T", tone: "text-warn" },
  deleted: { letter: "D", tone: "text-bad" },
  conflicted: { letter: "C", tone: "text-bad" },
};
