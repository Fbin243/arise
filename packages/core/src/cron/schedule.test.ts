import { describe, expect, it } from "bun:test";
import { nextRun, nextRuns, parseDuration, parseSchedule } from "./schedule.js";

const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);

describe("schedule parsing", () => {
  it("parses durations", () => {
    expect(parseDuration("90s")).toBe(90_000);
    expect(parseDuration("2h")).toBe(7_200_000);
    expect(parseDuration("1d")).toBe(86_400_000);
    expect(parseDuration("0s")).toBeNull();
    expect(parseDuration("soon")).toBeNull();
  });

  it("parses every, once and cron forms", () => {
    expect(parseSchedule("every 2h")).toEqual({ ok: true, schedule: { kind: "every", ms: 7_200_000 } });
    const once = parseSchedule("once 2026-03-01T09:00:00Z");
    expect(once).toEqual({ ok: true, schedule: { kind: "once", at: Date.UTC(2026, 2, 1, 9) } });
    const cron = parseSchedule("*/15 * * * *", "UTC");
    expect(cron).toEqual({ ok: true, schedule: { kind: "cron", expr: "*/15 * * * *", timezone: "UTC" } });
  });

  it("parses natural forms, bare ISO timestamps and relative delays", () => {
    const expr = (text: string) => {
      const r = parseSchedule(text, "UTC");
      if (!r.ok) return r.error;
      return r.schedule.kind === "cron" ? r.schedule.expr : r.schedule.kind;
    };
    expect(expr("daily at 09:00")).toBe("0 9 * * *");
    expect(expr("weekdays at 08:30")).toBe("30 8 * * 1-5");
    expect(expr("weekends at 10:15")).toBe("15 10 * * 0,6");
    expect(expr("every monday at 07:05")).toBe("5 7 * * 1");
    expect(expr("hourly")).toBe("0 * * * *");
    expect(expr("daily at 25:00")).toContain("bad time");
    expect(parseSchedule("2026-03-01T09:00:00Z")).toEqual({ ok: true, schedule: { kind: "once", at: Date.UTC(2026, 2, 1, 9) } });
    expect(parseSchedule("in 30m")).toEqual({ ok: true, schedule: { kind: "in", ms: 1_800_000 } });
    expect(parseSchedule("in soon").ok).toBe(false);
  });

  it("rejects bad schedules with a reason", () => {
    expect(parseSchedule("every soon").ok).toBe(false);
    expect(parseSchedule("once yesterday").ok).toBe(false);
    expect(parseSchedule("").ok).toBe(false);
    const bad = parseSchedule("not a cron");
    expect(bad.ok ? "" : bad.error).toContain("bad cron expression");
  });

  it("rejects invalid timezones when parsing calendar schedules", () => {
    expect(parseSchedule("daily at 09:00", "Invalid/Timezone")).toEqual({
      ok: false,
      error: 'invalid timezone "Invalid/Timezone"',
    });
    expect(parseSchedule("0 9 * * *", "Europe/NotACity")).toEqual({
      ok: false,
      error: 'invalid timezone "Europe/NotACity"',
    });
    expect(parseSchedule("0 9 * * *")).toEqual({ ok: true, schedule: { kind: "cron", expr: "0 9 * * *" } });
  });

  it("ignores timezone when parsing intervals, delays and one-shot timestamps", () => {
    const timezone = "Invalid/Timezone";
    expect(parseSchedule("every 2h", timezone)).toEqual({ ok: true, schedule: { kind: "every", ms: 7_200_000 } });
    expect(parseSchedule("in 30m", timezone)).toEqual({ ok: true, schedule: { kind: "in", ms: 1_800_000 } });
    expect(parseSchedule("once 2026-03-01T09:00:00Z", timezone)).toEqual({
      ok: true,
      schedule: { kind: "once", at: Date.UTC(2026, 2, 1, 9) },
    });
  });

  it("computes next runs", () => {
    const every = { kind: "every" as const, ms: 60_000 };
    expect(nextRun(every, T0)).toBe(T0 + 60_000);
    expect(nextRun({ kind: "once", at: T0 + 5 }, T0)).toBe(T0 + 5);
    expect(nextRun({ kind: "once", at: T0 - 5 }, T0)).toBeNull();
    const cron = { kind: "cron" as const, expr: "0 3 * * *", timezone: "UTC" };
    expect(nextRun(cron, T0)).toBe(Date.UTC(2026, 0, 1, 3));
    expect(nextRuns(cron, 2, T0)).toEqual([Date.UTC(2026, 0, 1, 3), Date.UTC(2026, 0, 2, 3)]);
  });
});
