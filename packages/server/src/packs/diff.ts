import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { MANIFEST_FILE } from "./manifest.js";
import { type TreeFile, listTree } from "./tree.js";

export type ChangeKind = "manifest" | "script" | "config";

export interface FileChange {
  path: string;
  status: "added" | "removed" | "modified";
  kind: ChangeKind;
  diff: string;
}

const CONTEXT = 3;
const MAX_LINES = 2000;
const SCRIPT_EXT = new Set([".py", ".sh", ".js", ".ts", ".mjs", ".rb", ".bash"]);

function lines(text: string): string[] {
  return text === "" ? [] : text.replace(/\n$/, "").split("\n");
}

function commonLength(a: readonly string[], b: readonly string[]): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

interface Op {
  op: " " | "-" | "+";
  text: string;
}

function lcsTable(x: readonly string[], y: readonly string[]): number[][] {
  const table = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) {
    const row = table[i] ?? [];
    const below = table[i + 1] ?? [];
    for (let j = y.length - 1; j >= 0; j--) {
      row[j] = x[i] === y[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  return table;
}

function middle(x: readonly string[], y: readonly string[]): Op[] {
  const table = lcsTable(x, y);
  const out: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    const xi = x[i];
    const yj = y[j];
    const dropX = xi !== undefined && (yj === undefined || (table[i + 1]?.[j] ?? 0) >= (table[i]?.[j + 1] ?? 0));
    if (xi !== undefined && xi === yj) {
      out.push({ op: " ", text: xi });
      i++;
      j++;
    } else if (xi !== undefined && dropX) {
      out.push({ op: "-", text: xi });
      i++;
    } else if (yj !== undefined) {
      out.push({ op: "+", text: yj });
      j++;
    }
  }
  return out;
}

function ops(a: readonly string[], b: readonly string[]): Op[] {
  const head = commonLength(a, b);
  const tail = commonLength(a.slice(head).reverse(), b.slice(head).reverse());
  const same = (list: readonly string[]): Op[] => list.map((text) => ({ op: " ", text }));
  return [
    ...same(a.slice(0, head)),
    ...middle(a.slice(head, a.length - tail), b.slice(head, b.length - tail)),
    ...same(a.slice(a.length - tail)),
  ];
}

export function unifiedDiff(before: string, after: string): string {
  const a = lines(before);
  const b = lines(after);
  if (a.length + b.length > MAX_LINES) return `(diff omitted: ${String(a.length)} lines before, ${String(b.length)} after)`;
  const all = ops(a, b);
  const keep = all.map(
    (entry, index) => entry.op !== " " || all.slice(Math.max(0, index - CONTEXT), index + CONTEXT + 1).some((e) => e.op !== " "),
  );
  const out: string[] = [];
  let hidden = false;
  all.forEach((entry, index) => {
    if (keep[index] === true) {
      hidden = false;
      out.push(`${entry.op}${entry.text}`);
    } else if (!hidden) {
      hidden = true;
      out.push("@@");
    }
  });
  return out.join("\n");
}

function kindOf(file: TreeFile | undefined, path: string): ChangeKind {
  if (path === MANIFEST_FILE) return "manifest";
  const script = path.startsWith("scripts/") || file?.executable === true || SCRIPT_EXT.has(extname(path).toLowerCase());
  return script ? "script" : "config";
}

function statusOf(was: TreeFile | undefined, now: TreeFile | undefined): FileChange["status"] {
  if (was === undefined) return "added";
  return now === undefined ? "removed" : "modified";
}

function textOf(root: string, path: string): string {
  return readFileSync(join(root, ...path.split("/")), "utf8");
}

export function diffPacks(oldDir: string, newDir: string): FileChange[] {
  const before = new Map(listTree(oldDir).map((file) => [file.path, file]));
  const after = new Map(listTree(newDir).map((file) => [file.path, file]));
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort();
  const changes: FileChange[] = [];
  for (const path of paths) {
    const was = before.get(path);
    const now = after.get(path);
    if (was !== undefined && now !== undefined && was.sha256 === now.sha256 && was.executable === now.executable) continue;
    const status = statusOf(was, now);
    const kind = kindOf(now ?? was, path);
    const old = was === undefined ? "" : textOf(oldDir, path);
    const next = now === undefined ? "" : textOf(newDir, path);
    const modeOnly = was !== undefined && now !== undefined && was.sha256 === now.sha256;
    const diff = modeOnly ? `mode changed: executable ${String(was.executable)} -> ${String(now.executable)}` : unifiedDiff(old, next);
    changes.push({ path, status, kind, diff });
  }
  return changes;
}
