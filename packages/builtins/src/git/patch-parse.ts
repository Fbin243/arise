import { createHash } from "node:crypto";
import type { DiffHunk, DiffLine } from "./workdir-types.js";

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export interface RawHunk {
  hunk: DiffHunk;
  raw: string[];
}

export interface ParsedPatch {
  header: string[];
  binary: boolean;
  truncated: boolean;
  hunks: RawHunk[];
}

interface Cursor {
  old: number;
  new: number;
}

function hunkId(header: string, body: string[]): string {
  return createHash("sha1").update(header).update("\n").update(body.join("\n")).digest("hex").slice(0, 12);
}

function lineOf(raw: string, cursor: Cursor): DiffLine {
  const mark = raw.charAt(0);
  const text = raw.slice(1);
  if (mark === "+") {
    cursor.new += 1;
    return { kind: "add", text, old: null, new: cursor.new - 1 };
  }
  if (mark === "-") {
    cursor.old += 1;
    return { kind: "del", text, old: cursor.old - 1, new: null };
  }
  if (mark === "\\") return { kind: "meta", text: raw, old: null, new: null };
  cursor.old += 1;
  cursor.new += 1;
  return { kind: "context", text, old: cursor.old - 1, new: cursor.new - 1 };
}

function count(value: string | undefined): number {
  return value === undefined ? 1 : Number(value);
}

function openHunk(header: string): RawHunk | null {
  const m = HUNK_HEADER.exec(header);
  if (!m) return null;
  const hunk: DiffHunk = {
    id: "",
    header,
    oldStart: Number(m[1]),
    oldLines: count(m[2]),
    newStart: Number(m[3]),
    newLines: count(m[4]),
    lines: [],
  };
  return { hunk, raw: [] };
}

function closeHunk(open: RawHunk): RawHunk {
  const cursor: Cursor = { old: open.hunk.oldStart, new: open.hunk.newStart };
  const lines = open.raw.map((raw) => lineOf(raw, cursor));
  return { raw: open.raw, hunk: { ...open.hunk, id: hunkId(open.hunk.header, open.raw), lines } };
}

function isBinaryMarker(line: string): boolean {
  return line.startsWith("Binary files ") || line === "GIT binary patch";
}

interface ParseState {
  out: ParsedPatch;
  open: RawHunk | null;
  seen: number;
  maxLines: number;
}

function consume(state: ParseState, line: string): boolean {
  const next = line.startsWith("@@ ") ? openHunk(line) : null;
  if (next) {
    if (state.open) state.out.hunks.push(closeHunk(state.open));
    state.open = next;
    return true;
  }
  if (!state.open) {
    state.out.header.push(line);
    if (isBinaryMarker(line)) state.out.binary = true;
    return true;
  }
  if (line === "") return true;
  if (state.seen >= state.maxLines) {
    state.out.truncated = true;
    return false;
  }
  state.open.raw.push(line);
  state.seen += 1;
  return true;
}

export function parsePatch(text: string, maxLines: number): ParsedPatch {
  const state: ParseState = { out: { header: [], binary: false, truncated: false, hunks: [] }, open: null, seen: 0, maxLines };
  for (const line of text.split("\n")) if (!consume(state, line)) break;
  if (state.open) state.out.hunks.push(closeHunk(state.open));
  return state.out;
}

function headerFor(parsed: ParsedPatch, path: string): string[] {
  if (parsed.header.some((line) => line.startsWith("new file mode"))) return parsed.header.filter((line) => line !== "");
  return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`];
}

export function selectedPatch(parsed: ParsedPatch, path: string, hunks: RawHunk[]): string {
  const body = hunks.flatMap((h) => [h.hunk.header, ...h.raw]);
  return `${[...headerFor(parsed, path), ...body].join("\n")}\n`;
}
