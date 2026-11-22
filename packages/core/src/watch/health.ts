import type { WatchInstance } from "./records.js";

export type WatchHealthState = "ok" | "idle" | "stale" | "failing" | "failed";

export interface WatchHealth {
  state: WatchHealthState;
  unhealthy: boolean;
  lastOkAt: number | null;
  detail: string;
}

const MIN_WINDOW_MS = 60_000;
const MAX_BACKOFF = 16;
const BACKOFF_AFTER = 3;

export function backoffFactor(failures: number): number {
  if (failures < BACKOFF_AFTER) return 1;
  return Math.min(2 ** (failures - BACKOFF_AFTER + 1), MAX_BACKOFF);
}

export function evaluateHealth(
  i: WatchInstance,
  view: { lastOkAt: number | null; at: number; staleFactor: number; runnable: boolean },
): WatchHealth {
  const { lastOkAt, at, staleFactor, runnable } = view;
  const ok = (detail: string): WatchHealth => ({ state: "ok", unhealthy: false, lastOkAt, detail });
  if (i.status === "failed") return { state: "failed", unhealthy: true, lastOkAt, detail: i.stopReason ?? i.lastError ?? "failed" };
  if (i.status !== "active") return { state: "idle", unhealthy: false, lastOkAt, detail: i.status };
  if (!runnable) return { state: "idle", unhealthy: false, lastOkAt, detail: "watcher is disabled or missing" };
  const window = staleFactor * Math.max(i.everyMs, MIN_WINDOW_MS);
  const reference = lastOkAt ?? i.createdAt;
  const quiet = at - reference;
  if (quiet <= window) return ok(i.failures > 0 ? `${String(i.failures)} recent failures` : "healthy");
  const minutes = Math.round(quiet / 60_000);
  if (i.failures > 0) {
    return {
      state: "failing",
      unhealthy: true,
      lastOkAt,
      detail: `no successful run for ${String(minutes)} min: ${i.lastError ?? "failing"}`,
    };
  }
  const lastRun = i.lastRunAt ?? i.createdAt;
  if (at - lastRun > window)
    return { state: "stale", unhealthy: true, lastOkAt, detail: `no run for ${String(Math.round((at - lastRun) / 60_000))} min` };
  return ok("healthy");
}
