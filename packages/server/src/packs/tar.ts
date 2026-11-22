import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { PackError, insideDir } from "./tree.js";

const BLOCK = 512;
const MAX_ENTRIES = 5000;
const MAX_TOTAL = 100 * 1024 * 1024;
const GZIP = [0x1f, 0x8b];

export interface TarEntry {
  path: string;
  mode: number;
  data: Uint8Array;
}

export interface TarContents {
  entries: TarEntry[];
  comment: string | undefined;
}

function field(block: Uint8Array, from: number, length: number): string {
  const slice = block.subarray(from, from + length);
  const end = slice.indexOf(0);
  return new TextDecoder().decode(end < 0 ? slice : slice.subarray(0, end));
}

function octal(block: Uint8Array, from: number, length: number): number {
  const text = field(block, from, length).trim();
  if (text === "") return 0;
  if (!/^[0-7]+$/.test(text)) throw new PackError("tar: unsupported numeric field");
  return Number.parseInt(text, 8);
}

function paxRecords(data: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  const buf = Buffer.from(data);
  let at = 0;
  while (at < buf.length) {
    const space = buf.indexOf(0x20, at);
    if (space < 0) break;
    const length = Number.parseInt(buf.subarray(at, space).toString("ascii"), 10);
    if (!Number.isFinite(length) || length <= space - at + 1 || at + length > buf.length) break;
    const body = buf.subarray(space + 1, at + length - 1).toString("utf8");
    const eq = body.indexOf("=");
    if (eq > 0) out[body.slice(0, eq)] = body.slice(eq + 1);
    at += length;
  }
  return out;
}

function safePath(raw: string): string {
  const path = raw.replace(/\/+$/, "");
  if (path === "" || path.startsWith("/") || path.includes("\0") || path.includes("\\") || /^[A-Za-z]:/.test(path)) {
    throw new PackError(`tar: unsafe path ${JSON.stringify(raw)}`);
  }
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.some((part) => part === "..")) throw new PackError(`tar: path escapes the archive: ${JSON.stringify(raw)}`);
  if (parts.some((part) => part.toLowerCase() === ".git"))
    throw new PackError(`tar: unsafe repository metadata path ${JSON.stringify(raw)}`);
  return parts.join("/");
}

interface Header {
  block: Uint8Array;
  kind: string;
  data: Uint8Array;
}

interface Pending {
  pax: Record<string, string>;
  longName: string | undefined;
}

function entryOf(header: Header, pending: Pending): TarEntry | undefined {
  const { block, kind, data } = header;
  const prefix = field(block, 345, 155);
  const named = pending.pax["path"] ?? pending.longName ?? `${prefix === "" ? "" : `${prefix}/`}${field(block, 0, 100)}`;
  if (kind === "5") {
    safePath(named);
    return undefined;
  }
  if (kind !== "0" && kind !== "\0" && kind !== "7") {
    throw new PackError(`tar: entry ${JSON.stringify(named)} has an unsupported type (links and devices are not allowed)`);
  }
  return { path: safePath(named), mode: octal(block, 100, 8), data };
}

interface State {
  entries: TarEntry[];
  comment: string | undefined;
  pending: Pending;
}

function apply(state: State, header: Header): void {
  const { kind, data } = header;
  if (kind === "g") state.comment = paxRecords(data)["comment"] ?? state.comment;
  else if (kind === "x") state.pending = { ...state.pending, pax: paxRecords(data) };
  else if (kind === "L") state.pending = { ...state.pending, longName: field(data, 0, data.length) };
  else {
    const entry = entryOf(header, state.pending);
    state.pending = { pax: {}, longName: undefined };
    if (entry === undefined) return;
    if (state.entries.length >= MAX_ENTRIES) throw new PackError("tar: too many entries");
    state.entries.push(entry);
  }
}

function headerAt(bytes: Uint8Array, at: number): Header & { next: number } {
  const block = bytes.subarray(at, at + BLOCK);
  const size = octal(block, 124, 12);
  const data = bytes.subarray(at + BLOCK, at + BLOCK + size);
  if (data.length !== size) throw new PackError("tar: truncated archive");
  return { block, data, kind: String.fromCharCode(block[156] ?? 0), next: at + BLOCK + Math.ceil(size / BLOCK) * BLOCK };
}

export function readTar(input: Uint8Array): TarContents {
  const bytes = input[0] === GZIP[0] && input[1] === GZIP[1] ? gunzipSync(input, { maxOutputLength: MAX_TOTAL }) : input;
  const state: State = { entries: [], comment: undefined, pending: { pax: {}, longName: undefined } };
  let total = 0;
  let at = 0;
  while (at + BLOCK <= bytes.length && !bytes.subarray(at, at + BLOCK).every((b) => b === 0)) {
    const header = headerAt(bytes, at);
    total += header.data.length;
    if (total > MAX_TOTAL) throw new PackError("tar: archive is too large");
    apply(state, header);
    at = header.next;
  }
  return { entries: state.entries, comment: state.comment };
}

export function stripCommonRoot(entries: readonly TarEntry[]): TarEntry[] {
  const roots = new Set(entries.map((entry) => entry.path.split("/")[0]));
  const [only] = [...roots];
  if (roots.size !== 1 || only === undefined || entries.some((entry) => entry.path === only)) return [...entries];
  return entries.map((entry) => ({ ...entry, path: entry.path.slice(only.length + 1) }));
}

export function writeEntries(entries: readonly TarEntry[], dest: string): void {
  const root = resolve(dest);
  mkdirSync(root, { recursive: true });
  for (const entry of entries) {
    const target = resolve(join(root, entry.path));
    if (!insideDir(root, target)) throw new PackError(`tar: path escapes the destination: ${JSON.stringify(entry.path)}`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, entry.data);
    chmodSync(target, (entry.mode & 0o111) !== 0 ? 0o755 : 0o644);
  }
}
