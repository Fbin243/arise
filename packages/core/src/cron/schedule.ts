import { Cron } from "croner";

export type Schedule =
  | { kind: "cron"; expr: string; timezone?: string }
  | { kind: "every"; ms: number }
  | { kind: "once"; at: number }
  | { kind: "in"; ms: number };

export type ParsedSchedule = { ok: true; schedule: Schedule } | { ok: false; error: string };

const UNITS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export function parseDuration(text: string): number | null {
  const m = /^\s*(\d+)\s*([smhd])\s*$/i.exec(text);
  if (m === null) return null;
  const ms = Number(m[1]) * (UNITS[(m[2] ?? "").toLowerCase()] ?? 0);
  return ms >= 1000 ? ms : null;
}

function errorOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: timezone });
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

function parseCron(expr: string, timezone: string | undefined): ParsedSchedule {
  if (timezone !== undefined && !isValidTimezone(timezone)) return { ok: false, error: `invalid timezone "${timezone}"` };
  try {
    new Cron(expr, { paused: true, ...(timezone === undefined ? {} : { timezone }) }).stop();
    return { ok: true, schedule: { kind: "cron", expr, ...(timezone === undefined ? {} : { timezone }) } };
  } catch (e) {
    return { ok: false, error: `bad cron expression "${expr}": ${errorOf(e)}` };
  }
}

const DAYS: Record<string, string> = {
  daily: "*",
  day: "*",
  weekdays: "1-5",
  weekends: "0,6",
  sun: "0",
  mon: "1",
  tue: "2",
  wed: "3",
  thu: "4",
  fri: "5",
  sat: "6",
};
const ISO = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;

function clock(text: string): { hour: number; minute: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (m === null) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}

function natural(raw: string): string | null | undefined {
  const lower = raw.toLowerCase();
  if (lower === "hourly") return "0 * * * *";
  const m = /^(?:every\s+)?(daily|day|weekdays|weekends|sun|mon|tue|wed|thu|fri|sat)[a-z]*\s+at\s+(.+)$/.exec(lower);
  if (m === null) return undefined;
  const at = clock(m[2] ?? "");
  if (at === null) return null;
  return `${at.minute} ${at.hour} * * ${DAYS[m[1] ?? ""] ?? "*"}`;
}

function afterDuration(raw: string, pattern: RegExp, noun: string, kind: "every" | "in"): ParsedSchedule | undefined {
  const text = pattern.exec(raw)?.[1];
  if (text === undefined) return undefined;
  const ms = parseDuration(text);
  return ms === null
    ? { ok: false, error: `bad ${noun} "${text}": use a number and a unit s, m, h or d, at least 1s` }
    : { ok: true, schedule: { kind, ms } };
}

function once(raw: string): ParsedSchedule | undefined {
  const stamp = /^once\s+(.+)$/i.exec(raw)?.[1] ?? (ISO.test(raw) ? raw : undefined);
  if (stamp === undefined) return undefined;
  const at = Date.parse(stamp);
  return Number.isNaN(at)
    ? { ok: false, error: `bad timestamp "${stamp}": use an ISO date` }
    : { ok: true, schedule: { kind: "once", at } };
}

export function parseSchedule(text: string, timezone?: string): ParsedSchedule {
  const raw = text.trim();
  if (raw === "") return { ok: false, error: "schedule is empty" };
  const fixed =
    afterDuration(raw, /^every\s+(\d.*)$/i, "interval", "every") ?? afterDuration(raw, /^in\s+(.+)$/i, "delay", "in") ?? once(raw);
  if (fixed !== undefined) return fixed;
  const expr = natural(raw);
  if (expr === null) return { ok: false, error: `bad time in "${raw}": use HH:MM, for example daily at 09:00` };
  return parseCron(expr ?? raw, timezone);
}

export function nextRun(schedule: Schedule, after: number): number | null {
  switch (schedule.kind) {
    case "every":
      return after + schedule.ms;
    case "in":
      return after + schedule.ms;
    case "once":
      return schedule.at > after ? schedule.at : null;
    case "cron": {
      const job = new Cron(schedule.expr, { paused: true, ...(schedule.timezone === undefined ? {} : { timezone: schedule.timezone }) });
      const next = job.nextRun(new Date(after));
      job.stop();
      return next === null ? null : next.getTime();
    }
  }
}

export function followUp(schedule: Schedule, after: number): number | null {
  return schedule.kind === "in" || schedule.kind === "once" ? null : nextRun(schedule, after);
}

export function nextRuns(schedule: Schedule, count: number, from: number): number[] {
  const out: number[] = [];
  let cursor = from;
  for (let i = 0; i < count; i++) {
    const next = nextRun(schedule, cursor);
    if (next === null) break;
    out.push(next);
    cursor = next;
  }
  return out;
}
