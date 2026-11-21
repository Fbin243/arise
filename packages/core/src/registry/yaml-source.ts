import { type Document, LineCounter, type Node, isMap, isScalar, isSeq, parseDocument } from "yaml";
import { TEMPLATE_FIELDS } from "../engine/template-syntax.js";

export type PathKey = string | number;

export interface ConfigProblem {
  file: string;
  line: number;
  col: number;
  path: string;
  message: string;
}

export function pathText(path: readonly PathKey[]): string {
  return path
    .map((part, i) => {
      if (typeof part === "number") return `[${String(part)}]`;
      return i === 0 ? part : `.${part}`;
    })
    .join("");
}

export function formatProblem(p: ConfigProblem): string {
  return `${p.file}:${String(p.line)}:${String(p.col)}: ${p.path === "" ? "" : `${p.path} `}${p.message}`;
}

export interface YamlSource {
  file: string;
  shift: number;
  text: string;
  doc: Document.Parsed;
  lines: LineCounter;
  value: unknown;
}

export function parseSource(file: string, text: string, shift = 0): { source: YamlSource; problems: ConfigProblem[] } {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, prettyErrors: false });
  const source: YamlSource = { file, shift, text, doc, lines, value: doc.errors.length > 0 ? undefined : doc.toJS() };
  const problems = doc.errors.map((error) => {
    const at = lines.linePos(error.pos[0]);
    return { file, line: at.line + shift, col: at.col, path: "", message: error.message.split("\n")[0] ?? error.message };
  });
  return { source, problems };
}

function child(node: unknown, part: PathKey): unknown {
  if (isMap(node)) {
    const pair = node.items.find((item) => isScalar(item.key) && String(item.key.value) === String(part));
    return pair?.value;
  }
  if (isSeq(node)) {
    if (typeof part === "number") return node.items[part];
    const named = node.items.find((item) => isMap(item) && String(item.get("id")) === part);
    if (named !== undefined) return named;
    return /^\d+$/.test(part) ? node.items[Number(part)] : undefined;
  }
  return undefined;
}

function nodeAt(doc: Document.Parsed, path: readonly PathKey[]): Node | undefined {
  let current: unknown = doc.contents;
  for (const part of path) {
    current = child(current, part);
    if (current === undefined) return undefined;
  }
  return current !== null && typeof current === "object" && "range" in current ? (current as Node) : undefined;
}

function keyNodeOf(doc: Document.Parsed, path: readonly PathKey[]): Node | undefined {
  const last = path[path.length - 1];
  if (last === undefined) return undefined;
  let parent: unknown = doc.contents;
  for (const part of path.slice(0, -1)) parent = child(parent, part);
  if (!isMap(parent)) return undefined;
  const pair = parent.items.find((item) => isScalar(item.key) && String(item.key.value) === String(last));
  return isScalar(pair?.key) ? pair.key : undefined;
}

export function locate(source: YamlSource, path: readonly PathKey[]): { line: number; col: number } {
  for (let depth = path.length; depth >= 0; depth--) {
    const sub = path.slice(0, depth);
    const key = depth === path.length && depth > 0 ? keyNodeOf(source.doc, sub) : undefined;
    const node = key ?? (depth === 0 ? (source.doc.contents ?? undefined) : nodeAt(source.doc, sub));
    const start = node?.range?.[0];
    if (start !== undefined) {
      const at = source.lines.linePos(start);
      return { line: at.line + source.shift, col: at.col };
    }
  }
  return { line: 1 + source.shift, col: 1 };
}

export function problemAt(source: YamlSource, path: readonly PathKey[], message: string): ConfigProblem {
  const at = locate(source, path);
  return { file: source.file, line: at.line, col: at.col, path: pathText(path), message };
}

const TEMPLATE_ALLOWED = new Set<string>(TEMPLATE_FIELDS);
const FREE_TEXT = new Set(["system", "body", "description", "name", "role"]);

function walkMisplaced(node: unknown, path: PathKey[], allowed: boolean, out: Array<{ path: PathKey[]; message: string }>): void {
  if (typeof node === "string") {
    if (!allowed && node.includes("{{")) {
      out.push({ path, message: `templates are only allowed in ${TEMPLATE_FIELDS.join(", ")}; this field takes a plain value` });
    }
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item, i) => walkMisplaced(item, [...path, i], allowed, out));
    return;
  }
  if (typeof node === "object" && node !== null) {
    for (const [key, item] of Object.entries(node)) {
      if (!FREE_TEXT.has(key)) walkMisplaced(item, [...path, key], allowed || TEMPLATE_ALLOWED.has(key), out);
    }
  }
}

export function misplacedTemplates(value: unknown): Array<{ path: PathKey[]; message: string }> {
  const out: Array<{ path: PathKey[]; message: string }> = [];
  walkMisplaced(value, [], false, out);
  return out;
}
