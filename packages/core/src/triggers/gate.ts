import { HOLD_LEASE_MS, type Hold } from "../engine/holds.js";
import type { Store } from "../store/index.js";
import type { TriggerRow } from "../store/triggers.js";

const UNITS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000 };

export function parseRateLimit(text: string | null): { n: number; windowMs: number } | undefined {
  if (text === null || text === "") return undefined;
  const m = /^(\d+)\s*\/\s*([smh])$/i.exec(text.trim());
  if (m === null) return undefined;
  const n = Number(m[1]);
  const unit = (m[2] ?? "m").toLowerCase();
  const windowMs = UNITS[unit];
  if (!Number.isFinite(n) || n < 1 || windowMs === undefined) return undefined;
  return { n, windowMs };
}

export function triggerRateOk(store: Store, row: TriggerRow, now: number): boolean {
  const rate = parseRateLimit(row.rateLimit);
  if (rate === undefined) return true;
  return store.triggers.countSince(row.id, now - rate.windowMs) < rate.n;
}

export function triggerAcquire(store: Store, row: TriggerRow, holder: string, now: number): Hold | undefined {
  if (row.concurrency === null) return { tokens: [] };
  const token = store.semaphores.acquire({
    key: `trigger:${row.id}`,
    holder,
    limit: row.concurrency,
    now,
    until: now + HOLD_LEASE_MS,
  });
  return token === undefined ? undefined : { tokens: [token] };
}
