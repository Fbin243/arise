import type { WatchRunView } from "./api.js";

function duration(ms: number): string {
  if (ms % 3_600_000 === 0) return `${String(ms / 3_600_000)}h`;
  if (ms % 60_000 === 0) return `${String(ms / 60_000)}m`;
  return `${String(Math.round(ms / 1000))}s`;
}

function bound(w: Pick<WatchLine, "questId" | "sessionId">): string {
  if (w.questId !== null) return `quest ${w.questId.slice(0, 8)}`;
  if (w.sessionId !== null) return `session ${w.sessionId}`;
  return "unbound";
}

export interface WatchLine {
  short: string;
  status: string;
  watcherId: string;
  params: Record<string, string>;
  everyMs: number;
  expiresAt: number | null;
  origin: string;
  questId: string | null;
  sessionId: string | null;
  stopReason: string | null;
  lastError: string | null;
  lastRun: { status: string } | null;
}

export interface WatcherDefLine {
  id: string;
  enabled: boolean;
  value: {
    description: string;
    every: string;
    ttlMin: number;
    params: { name: string; required: boolean; default?: string | undefined }[];
    background: unknown[];
  };
}

export function formatWatch(w: WatchLine, now = Date.now()): string {
  const params = Object.entries(w.params)
    .map(([k, v]) => `${k}=${v}`)
    .join(" ");
  const left = w.expiresAt === null ? "always" : `${String(Math.max(0, Math.round((w.expiresAt - now) / 60_000)))}m left`;
  const why = w.status === "active" ? "" : ` (${w.stopReason ?? w.lastError ?? w.status})`;
  const last = w.lastRun === null ? "-" : w.lastRun.status;
  return `${w.short}  ${w.status.padEnd(7)} ${w.watcherId.padEnd(16)} ${params}  every ${duration(w.everyMs)}  ${left}  ${bound(w)}  ${w.origin}  last ${last}${why}`;
}

export function formatWatcherDef(w: WatcherDefLine): string {
  const params = w.value.params.map((p) => `${p.name}${p.required ? "*" : ""}${p.default === undefined ? "" : `=${p.default}`}`).join(" ");
  const state = w.enabled ? "" : " disabled";
  const bg = w.value.background.length === 0 ? "" : `  background ${String(w.value.background.length)}`;
  const about = w.value.description === "" ? "" : `  ${w.value.description}`;
  return `${w.id.padEnd(16)} every ${w.value.every}  ttl ${String(w.value.ttlMin)}m  params ${params || "-"}${bg}${state}${about}`;
}

export function formatWatchRun(r: Pick<WatchRunView, "startedAt" | "status" | "events" | "detail">): string {
  return `${new Date(r.startedAt).toISOString()}  ${r.status.padEnd(7)} events ${String(r.events).padEnd(3)} ${r.detail.replace(/\s+/g, " ").slice(0, 80)}`;
}
