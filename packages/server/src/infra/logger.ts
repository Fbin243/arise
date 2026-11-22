import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname } from "node:path";

export const LEVELS = ["trace", "debug", "info", "warn", "error", "fatal"] as const;
export type LevelName = (typeof LEVELS)[number];

export interface LogEntry {
  ts: number;
  level: LevelName;
  msg: string;
  fields: Record<string, unknown>;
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
  private readonly listeners = new Set<(e: LogEntry) => void>();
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
    appendFileSync(this.path, `${lines.join("\n")}\n`, { mode: 0o600 });
    for (const l of lines) {
      const e = normalizeLine(l);
      if (e !== null) for (const fn of this.listeners) fn(e);
    }
  }

  log(level: LevelName, msg: string, fields: Record<string, unknown> = {}): void {
    this.write(JSON.stringify({ ...fields, level, ts: Date.now(), msg }));
  }

  subscribe(fn: (e: LogEntry) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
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
