import { type Comment, lineAt } from "./lexer.js";

const identChar = /[A-Za-z0-9_]/;

function skipString(src: string, start: number): number {
  let i = start + 1;
  while (i < src.length && src[i] !== '"') {
    if (src[i] === "\\") i++;
    i++;
  }
  return i + 1;
}

function rawStringEnd(src: string, start: number): number {
  let i = start + 1;
  let hashes = 0;
  while (src[i] === "#") {
    hashes++;
    i++;
  }
  if (src[i] !== '"') return -1;
  const close = `"${"#".repeat(hashes)}`;
  const end = src.indexOf(close, i + 1);
  return end < 0 ? src.length : end + close.length;
}

function rawStringStart(src: string, i: number): boolean {
  if (src[i] !== "r") return false;
  const prev = src[i - 1] ?? "";
  if (prev === "b" || prev === "c") return !identChar.test(src[i - 2] ?? "");
  return !identChar.test(prev);
}

function skipQuote(src: string, start: number): number {
  const next = src[start + 1] ?? "";
  if (next === "\\") {
    const end = src.indexOf("'", start + 3);
    return end < 0 ? src.length : end + 1;
  }
  const width = (src.codePointAt(start + 1) ?? 0) > 0xffff ? 2 : 1;
  if (src[start + 1 + width] === "'") return start + width + 2;
  return start + 1;
}

function blockEnd(src: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < src.length) {
    if (src.startsWith("/*", i)) {
      depth++;
      i += 2;
    } else if (src.startsWith("*/", i)) {
      depth--;
      i += 2;
      if (depth === 0) return i;
    } else i++;
  }
  return src.length;
}

function lineEnd(src: string, start: number): number {
  const end = src.indexOf("\n", start);
  return end < 0 ? src.length : end;
}

function skipOther(src: string, i: number): number {
  const ch = src[i] ?? "";
  if (ch === '"') return skipString(src, i);
  if (ch === "'") return skipQuote(src, i);
  if (!rawStringStart(src, i)) return i + 1;
  const end = rawStringEnd(src, i + 1);
  return end < 0 ? i + 1 : end;
}

export function findRustComments(src: string): Comment[] {
  const comments: Comment[] = [];
  let i = 0;
  while (i < src.length) {
    const marker = src.slice(i, i + 2);
    if (marker !== "//" && marker !== "/*") {
      i = skipOther(src, i);
      continue;
    }
    const end = marker === "//" ? lineEnd(src, i) : blockEnd(src, i);
    comments.push({ line: lineAt(src, i), text: src.slice(i, end) });
    i = end;
  }
  return comments;
}
