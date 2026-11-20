export type { WatchOrigin, WatchRunStatus, WatchStatus } from "../store/schema.js";
import type { WatchOrigin, WatchRunStatus, WatchStatus } from "../store/schema.js";

export const WATCH_ORIGINS: readonly WatchOrigin[] = ["background", "agent", "user"];

export interface WatchInstance {
  id: string;
  key: string | null;
  watcherId: string;
  params: Record<string, string>;
  origin: WatchOrigin;
  questId: string | null;
  sessionId: string | null;
  deliver: string[] | null;
  everyMs: number;
  expiresAt: number | null;
  state: Record<string, unknown>;
  status: WatchStatus;
  stopReason: string | null;
  lastRunAt: number | null;
  lastError: string | null;
  runs: number;
  failures: number;
  unhealthyAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface WatchRun {
  id: string;
  instanceId: string;
  status: WatchRunStatus;
  startedAt: number;
  finishedAt: number | null;
  detail: string;
  events: number;
}

export interface NewWatchInstance {
  key?: string;
  watcherId: string;
  params: Record<string, string>;
  origin: WatchOrigin;
  questId?: string;
  sessionId?: string;
  deliver?: string[];
  everyMs: number;
  expiresAt?: number;
}

export function stableParams(params: Record<string, string>): string {
  return JSON.stringify(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)));
}

export function backgroundKey(watcherId: string, params: Record<string, string>): string {
  return `bg:${watcherId}:${stableParams(params)}`;
}
