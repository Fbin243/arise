import { Cron } from "croner";

export type Schedule = { kind: "cron"; expr: string; timezone?: string } | { kind: "every"; ms: number } | { kind: "once"; at: number };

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

function parseCron(expr: string, timezone: string | undefined): ParsedSchedule {
  try {
    new Cron(expr, { paused: true, ...(timezone === undefined ? {} : { timezone }) }).stop();
    return { ok: true, schedule: { kind: "cron", expr, ...(timezone === undefined ? {} : { timezone }) } };
  } catch (e) {
    return { ok: false, error: `bad cron expression "${expr}": ${errorOf(e)}` };
  }
}

export function parseSchedule(text: string, timezone?: string): ParsedSchedule {
  const raw = text.trim();
  const every = /^every\s+(.+)$/i.exec(raw);
  if (every !== null) {
    const ms = parseDuration(every[1] ?? "");
    return ms === null
      ? { ok: false, error: `bad interval "${every[1] ?? ""}": use a number and a unit s, m, h or d, at least 1s` }
      : { ok: true, schedule: { kind: "every", ms } };
  }
  const once = /^once\s+(.+)$/i.exec(raw);
  if (once !== null) {
    const at = Date.parse(once[1] ?? "");
    return Number.isNaN(at)
      ? { ok: false, error: `bad timestamp "${once[1] ?? ""}": use an ISO date` }
      : { ok: true, schedule: { kind: "once", at } };
  }
  if (raw === "") return { ok: false, error: "schedule is empty" };
  return parseCron(raw, timezone);
}

export function nextRun(schedule: Schedule, after: number): number | null {
  switch (schedule.kind) {
    case "every":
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
