import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname } from "node:path";

export const LEVELS = ["trace", "debug", "info", "warn", "error", "fatal"] as const;
export type LevelName = (typeof LEVELS)[number];

export interface LogEntry {
  ts: number;
  level: LevelName;
  msg: string;
  fields: Record<string, unknown>;
}

export interface PositionedLogEntry extends LogEntry {
  id: string;
}

interface LogFile {
  path: string;
  key: string;
  size: number;
}

function logFile(path: string): LogFile | undefined {
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
  if (stat === undefined) return undefined;
  return { path, key: `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`, size: Number(stat.size) };
}

const READ_CHUNK = 64 * 1024;

function readChunk(fd: number, start: number, length: number): Buffer {
  const bytes = Buffer.allocUnsafe(length);
  let filled = 0;
  while (filled < length) {
    const count = readSync(fd, bytes, { offset: filled, length: length - filled, position: start + filled });
    if (count === 0) throw new Error("Unexpected end of log file");
    filled += count;
  }
  return bytes;
}

function decodeLine(prefix: Buffer, fragments: Buffer[]): string {
  if (fragments.length === 0) return prefix.toString("utf8");
  fragments.push(prefix);
  const line = Buffer.concat(fragments.reverse()).toString("utf8");
  fragments.length = 0;
  return line;
}

function* backwardLines(fd: number, size: number, offset: number) {
  const fragments: Buffer[] = [];
  let lineEnd = size;
  for (let end = size; end > offset; ) {
    const start = Math.max(offset, end - READ_CHUNK);
    const chunk = readChunk(fd, start, end - start);
    let stop = chunk.length;
    while (stop > 0) {
      const newline = chunk.lastIndexOf(10, stop - 1);
      if (newline === -1) break;
      const lineStart = start + newline + 1;
      if (lineStart < lineEnd) {
        yield { line: decodeLine(chunk.subarray(newline + 1, stop), fragments), end: lineEnd };
      }
      lineEnd = lineStart;
      stop = newline;
    }
    if (stop > 0) fragments.push(chunk.subarray(0, stop));
    end = start;
  }
  if (lineEnd > offset) yield { line: decodeLine(Buffer.alloc(0), fragments), end: lineEnd };
}

function readTail(file: LogFile, offset: number, limit: number, minLevel: LevelName): PositionedLogEntry[] {
  if (offset === file.size) return [];
  const entries: PositionedLogEntry[] = [];
  const minRank = levelRank(minLevel);
  const fd = openSync(file.path, "r");
  try {
    for (const { line, end } of backwardLines(fd, file.size, offset)) {
      const entry = normalizeLine(line);
      if (entry === null || levelRank(entry.level) < minRank) continue;
      entries.push({ ...entry, id: `${file.key}:${end}` });
      if (entries.length === limit) break;
    }
  } finally {
    closeSync(fd);
  }
  return entries;
}

function fromPosition(files: LogFile[], cursor: string | undefined) {
  const split = cursor?.lastIndexOf(":") ?? -1;
  const index = files.findIndex((file) => file.key === cursor?.slice(0, split));
  const matched = files[index];
  const offset = Number(cursor?.slice(split + 1));
  if (matched === undefined || !Number.isSafeInteger(offset) || offset < 0 || offset > matched.size) {
    return { index: files.length - 1, offset: 0 };
  }
  return { index, offset };
}

const PINO_LEVELS: Record<number, LevelName> = { 10: "trace", 20: "debug", 30: "info", 40: "warn", 50: "error", 60: "fatal" };

export function isLevel(v: string): v is LevelName {
  return (LEVELS as readonly string[]).includes(v);
}

export function levelRank(l: LevelName): number {
  return LEVELS.indexOf(l);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function normalizeLine(line: string): LogEntry | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  const { level, time, ts, msg, pid: _pid, hostname: _host, ...fields } = raw;
  let name: LevelName = "info";
  if (typeof level === "number") name = PINO_LEVELS[level] ?? "info";
  else if (typeof level === "string" && isLevel(level)) name = level;
  let at = Date.now();
  if (typeof time === "number") at = time;
  else if (typeof ts === "number") at = ts;
  return { ts: at, level: name, msg: typeof msg === "string" ? msg : "", fields };
}

export interface FileLogOptions {
  maxBytes?: number;
  keep?: number;
}

export class FileLog {
  private readonly listeners = new Set<(e: PositionedLogEntry) => void>();
  private readonly maxBytes: number;
  private readonly keep: number;

  constructor(
    readonly path: string,
    o: FileLogOptions = {},
  ) {
    this.maxBytes = o.maxBytes ?? 5 * 1024 * 1024;
    this.keep = o.keep ?? 3;
    mkdirSync(dirname(path), { recursive: true });
  }

  private rotate(): void {
    if (!existsSync(this.path) || statSync(this.path).size < this.maxBytes) return;
    rmSync(`${this.path}.${this.keep}`, { force: true });
    for (let i = this.keep - 1; i >= 1; i--) {
      const from = `${this.path}.${i}`;
      if (existsSync(from)) renameSync(from, `${this.path}.${i + 1}`);
    }
    renameSync(this.path, `${this.path}.1`);
  }

  write(chunk: string): void {
    const lines = chunk.split("\n").filter((l) => l.trim() !== "");
    if (lines.length === 0) return;
    this.rotate();
    const data = `${lines.join("\n")}\n`;
    appendFileSync(this.path, data, { mode: 0o600 });
    if (this.listeners.size === 0) return;
    const file = logFile(this.path);
    if (file === undefined) return;
    let position = file.size - Buffer.byteLength(data);
    for (const line of lines) {
      position += Buffer.byteLength(line) + 1;
      const entry = normalizeLine(line);
      if (entry !== null) {
        const positioned = { ...entry, id: `${file.key}:${position}` };
        for (const fn of this.listeners) fn(positioned);
      }
    }
  }

  log(level: LevelName, msg: string, fields: Record<string, unknown> = {}): void {
    this.write(JSON.stringify({ ...fields, level, ts: Date.now(), msg }));
  }

  subscribe(fn: (e: PositionedLogEntry) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  snapshot(limit: number, minLevel: LevelName, cursor?: string): { entries: PositionedLogEntry[]; cursor: string } {
    const paths = [this.path, ...Array.from({ length: Math.max(1, this.keep) }, (_, index) => `${this.path}.${index + 1}`)];
    const files = paths.map(logFile).filter((file) => file !== undefined);
    const newest = files[0];
    const boundary = fromPosition(files, cursor);
    const entries: PositionedLogEntry[] = [];
    for (const [index, file] of files.entries()) {
      if (index > boundary.index || entries.length >= limit) break;
      entries.push(...readTail(file, index === boundary.index ? boundary.offset : 0, limit - entries.length, minLevel));
    }
    return { entries: entries.reverse(), cursor: newest === undefined ? "0" : `${newest.key}:${newest.size}` };
  }

  tail(limit: number, minLevel: LevelName = "trace"): LogEntry[] {
    const files = [`${this.path}.1`, this.path].filter((f) => existsSync(f));
    const lines = files.flatMap((f) => readFileSync(f, "utf8").split("\n"));
    const out: LogEntry[] = [];
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
      const e = normalizeLine(lines[i] ?? "");
      if (e !== null && levelRank(e.level) >= levelRank(minLevel)) out.push(e);
    }
    return out.reverse();
  }
}
