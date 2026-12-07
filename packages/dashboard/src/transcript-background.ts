import type { TranscriptEntry } from "./api";

export interface BackgroundResult {
  id: string;
  kind: string;
  state: string;
  command: string;
  output: string;
  exitCode: number | null;
}

export interface BackgroundJob {
  id: string;
  launched: number;
  finished: number | null;
  state: string | null;
  exitCode: number | null;
}

const opening = "<background-result";
const closing = /\n?<\/background-result>\s*$/;
const exitLine = /(?:^|\n)\s*exit code:\s*(-?\d+)[^\n]*$/i;
const launchId = /shell ID:\s*([A-Za-z0-9_-]+)/;

function attribute(header: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(header)?.[1];
}

function split(text: string): { header: string; command: string; body: string } | null {
  const marker = text.indexOf(" command=\"");
  if (marker >= 0) {
    const end = text.indexOf("\">\n", marker);
    const close = end >= 0 ? end : text.indexOf("\">", marker);
    if (close < 0) return null;
    return { header: text.slice(0, marker), command: text.slice(marker + 10, close), body: text.slice(close + 2) };
  }
  const end = text.indexOf(">");
  if (end < 0) return null;
  return { header: text.slice(0, end), command: "", body: text.slice(end + 1) };
}

function exitCode(exit: string | undefined, state: string): number | null {
  if (exit !== undefined) return Number(exit);
  return state === "completed" ? 0 : null;
}

export function backgroundResult(entry: TranscriptEntry): BackgroundResult | null {
  if (entry.kind !== "prompt") return null;
  const text = entry.text.trimStart();
  if (!text.startsWith(opening)) return null;
  const parts = split(text);
  const id = parts ? attribute(parts.header, "id") : undefined;
  if (!parts || !id) return null;
  const output = parts.body.replace(/^\n/, "").replace(closing, "");
  const exit = exitLine.exec(output)?.[1];
  const state = attribute(parts.header, "state") ?? "completed";
  return {
    id,
    kind: attribute(parts.header, "kind") ?? "shell",
    state,
    command: parts.command,
    output,
    exitCode: exitCode(exit, state),
  };
}

export function backgroundLaunch(entry: TranscriptEntry): string | null {
  if (entry.kind !== "tool") return null;
  return launchId.exec(entry.output)?.[1] ?? null;
}

export function backgroundJobs(entries: Iterable<TranscriptEntry>): Map<string, BackgroundJob> {
  const jobs = new Map<string, BackgroundJob>();
  for (const entry of entries) {
    const launched = backgroundLaunch(entry);
    if (launched && !jobs.has(launched)) jobs.set(launched, { id: launched, launched: entry.ts, finished: null, state: null, exitCode: null });
    const result = backgroundResult(entry);
    if (!result) continue;
    const job = jobs.get(result.id) ?? { id: result.id, launched: entry.ts, finished: null, state: null, exitCode: null };
    jobs.set(result.id, { ...job, finished: entry.ts, state: result.state, exitCode: result.exitCode });
  }
  return jobs;
}

export function shortJobId(id: string): string {
  return id.length > 10 ? `${id.slice(0, 10)}…` : id;
}
