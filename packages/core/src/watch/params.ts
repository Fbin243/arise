import { parseDuration } from "../cron/schedule.js";
import type { Watcher } from "../registry/schemas.js";

export const MIN_WATCH_EVERY_MS = 5_000;

export type ParamResult = { ok: true; params: Record<string, string> } | { ok: false; error: string };

export function resolveParams(def: Watcher, given: Record<string, string>): ParamResult {
  const known = new Set(def.params.map((p) => p.name));
  const unknown = Object.keys(given).filter((k) => !known.has(k));
  if (unknown.length > 0) {
    return { ok: false, error: `unknown parameter ${unknown.join(", ")} (watcher ${def.id} takes ${[...known].join(", ") || "none"})` };
  }
  const params: Record<string, string> = {};
  const missing: string[] = [];
  for (const p of def.params) {
    const value = given[p.name] ?? p.default;
    if (value === undefined || value === "") {
      if (p.required) missing.push(p.name);
      continue;
    }
    params[p.name] = value;
  }
  if (missing.length > 0) return { ok: false, error: `watcher ${def.id} needs ${missing.join(", ")}` };
  return { ok: true, params };
}

export type EveryResult = { ok: true; ms: number } | { ok: false; error: string };

export function resolveEvery(text: string): EveryResult {
  const ms = parseDuration(text);
  if (ms === null) return { ok: false, error: `every "${text}" is not a duration like 30s or 5m` };
  if (ms < MIN_WATCH_EVERY_MS) return { ok: false, error: `every "${text}" is below the 5s minimum` };
  return { ok: true, ms };
}

export function paramEnv(params: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(params).map(([k, v]) => [`ARISE_PARAM_${k.toUpperCase()}`, v]));
}
