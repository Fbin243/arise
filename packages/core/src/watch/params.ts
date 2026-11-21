import { parseDuration, parseSchedule } from "../cron/schedule.js";
import type { CronJob } from "../registry/schemas/cron.js";
import type { JobParam } from "../registry/schemas/watcher.js";

export const MIN_WATCH_EVERY_MS = 5_000;
export const DEFAULT_WATCH_EVERY = "1m";
export const DEFAULT_WATCH_TTL_MIN = 120;

export type ParamResult = { ok: true; params: Record<string, string> } | { ok: false; error: string };

export interface ParamSource {
  id: string;
  params: JobParam[];
}

export function isTemplate(job: CronJob): boolean {
  return job.then.uses === "script" && (job.params.length > 0 || job.instances.length > 0 || job.ttlMin !== undefined);
}

export function resolveParams(def: ParamSource, given: Record<string, string>): ParamResult {
  const known = new Set(def.params.map((p) => p.name));
  const unknown = Object.keys(given).filter((k) => !known.has(k));
  if (unknown.length > 0) {
    return { ok: false, error: `unknown parameter ${unknown.join(", ")} (job ${def.id} takes ${[...known].join(", ") || "none"})` };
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
  if (missing.length > 0) return { ok: false, error: `job ${def.id} needs ${missing.join(", ")}` };
  return { ok: true, params };
}

export type EveryResult = { ok: true; ms: number } | { ok: false; error: string };

export function resolveEvery(text: string): EveryResult {
  const ms = parseDuration(text);
  if (ms === null) return { ok: false, error: `every "${text}" is not a duration like 30s or 5m` };
  if (ms < MIN_WATCH_EVERY_MS) return { ok: false, error: `every "${text}" is below the 5s minimum` };
  return { ok: true, ms };
}

export function cadenceOf(job: Pick<CronJob, "schedule">): string {
  const m = job.schedule === undefined ? null : /^\s*every\s+(\d.*?)\s*$/i.exec(job.schedule);
  return m?.[1] ?? DEFAULT_WATCH_EVERY;
}

export function ttlOf(job: Pick<CronJob, "ttlMin">): number {
  return job.ttlMin ?? DEFAULT_WATCH_TTL_MIN;
}

export function templateProblems(job: CronJob): string[] {
  const where = `cron ${job.id}`;
  const out: string[] = [];
  if (job.then.uses !== "script") {
    if (job.params.length > 0 || job.instances.length > 0 || job.ttlMin !== undefined) {
      out.push(`${where}: params, instances and ttlMin need a script call (then: { uses: script })`);
    }
    return out;
  }
  if (!isTemplate(job)) return out;
  if (job.schedule !== undefined && !/^\s*every\s/i.test(job.schedule)) {
    out.push(`${where}: a job with params, instances or ttlMin runs as watch instances; use "every <duration>" or no schedule`);
  } else if (job.schedule !== undefined) {
    const parsed = parseSchedule(job.schedule, job.timezone);
    if (!parsed.ok) out.push(`${where}: ${parsed.error}`);
  }
  const every = resolveEvery(cadenceOf(job));
  if (!every.ok) out.push(`${where}: ${every.error}`);
  const names = job.params.map((p) => p.name);
  for (const n of new Set(names.filter((x, i) => names.indexOf(x) !== i))) out.push(`${where}: duplicate param "${n}"`);
  job.instances.forEach((b, i) => {
    const resolved = resolveParams(job, b.params);
    if (!resolved.ok) out.push(`${where}: instances[${String(i)}]: ${resolved.error}`);
    const own = b.every === undefined ? undefined : resolveEvery(b.every);
    if (own !== undefined && !own.ok) out.push(`${where}: instances[${String(i)}]: ${own.error}`);
  });
  return out;
}

export function paramEnv(params: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(params).map(([k, v]) => [`ARISE_PARAM_${k.toUpperCase()}`, v]));
}
