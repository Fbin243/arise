import { describe, expect, it } from "bun:test";
import { Store } from "../store/index.js";
import { type ExecResult, type JobSpec, CronService } from "./service.js";
import { nextRun, nextRuns, parseDuration, parseSchedule } from "./schedule.js";

const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);

function job(over: Partial<JobSpec> = {}): JobSpec {
  return {
    key: "j",
    id: "j",
    scheduleText: "every 1h",
    timezone: undefined,
    enabled: true,
    concurrency: "skip",
    catchUp: false,
    then: { uses: "poll", with: { probe: "x.y", with: {} } },
    deliver: [],
    path: undefined,
    repoId: undefined,
    temp: undefined,
    template: false,
    ...over,
  };
}

function harness(jobs: JobSpec[], exec: (j: JobSpec) => Promise<ExecResult> = async () => ({ detail: "ok", events: 1 })) {
  const store = new Store();
  const ran: string[] = [];
  const svc = new CronService(store, {
    list: () => jobs,
    now: () => T0,
    execute: async (j, trigger) => {
      ran.push(`${j.key}:${trigger}`);
      return exec(j);
    },
  });
  return { store, svc, ran };
}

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

describe("cron service", () => {
  it("fires an every job once its interval elapses", () => {
    const h = harness([job()]);
    expect(h.svc.tick(T0)).toEqual([]);
    expect(h.svc.tick(T0 + 30 * 60_000)).toEqual([]);
    expect(h.svc.tick(T0 + 3_600_000)).toEqual(["j"]);
    expect(h.svc.nextRunAt(job())).toBe(T0 + 7_200_000);
  });

  it("fires cron expressions at the scheduled minute", async () => {
    const h = harness([job({ scheduleText: "*/5 * * * *", timezone: "UTC" })]);
    expect(h.svc.tick(T0 + 1000)).toEqual([]);
    expect(h.svc.tick(T0 + 5 * 60_000 + 1000)).toEqual(["j"]);
    await h.svc.idle();
    expect(h.ran).toEqual(["j:scheduled"]);
  });

  it("fires a once job a single time", () => {
    const h = harness([job({ scheduleText: `once ${new Date(T0 + 10_000).toISOString()}` })]);
    expect(h.svc.tick(T0)).toEqual([]);
    expect(h.svc.tick(T0 + 10_000)).toEqual(["j"]);
    expect(h.svc.tick(T0 + 20_000)).toEqual([]);
    expect(h.svc.nextRunAt(job({ scheduleText: `once ${new Date(T0 + 10_000).toISOString()}` }))).toBeNull();
  });

  it("fires an in-delay job once, counted from when the job was first seen or edited", () => {
    const h = harness([job({ scheduleText: "in 30m" })]);
    expect(h.svc.tick(T0)).toEqual([]);
    expect(h.svc.nextRunAt(job({ scheduleText: "in 30m" }))).toBe(T0 + 30 * 60_000);
    expect(h.svc.tick(T0 + 29 * 60_000)).toEqual([]);
    expect(h.svc.tick(T0 + 31 * 60_000)).toEqual(["j"]);
    expect(h.svc.tick(T0 + 120 * 60_000)).toEqual([]);
    expect(h.svc.nextRunAt(job({ scheduleText: "in 30m" }))).toBeNull();
  });

  it("keeps script state per job and survives schedule changes", () => {
    const h = harness([job()]);
    expect(h.svc.scriptState("j")).toEqual({});
    h.svc.setScriptState("j", { seen: ["a"] });
    expect(h.svc.scriptState("j")).toEqual({ seen: ["a"] });
    h.svc.tick(T0);
    expect(h.svc.scriptState("j")).toEqual({ seen: ["a"] });
    h.svc.setScriptState("j", null);
    expect(h.svc.scriptState("j")).toEqual({});
  });

  it("does not fire disabled or unscheduled jobs but run-now always works", async () => {
    const h = harness([job({ enabled: false }), job({ key: "m", id: "m", scheduleText: undefined })]);
    h.svc.tick(T0);
    expect(h.svc.tick(T0 + 7_200_000)).toEqual([]);
    const { done } = h.svc.trigger(job({ enabled: false }), "manual");
    const rec = await done;
    expect(rec).toMatchObject({ status: "success", trigger: "manual", detail: "ok", events: 1 });
    const manual = await h.svc.trigger(job({ key: "m", id: "m", scheduleText: undefined }), "webhook").done;
    expect(manual.trigger).toBe("webhook");
  });

  it("records skipped when a run overlaps with concurrency skip", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const h = harness([job()], async () => {
      await gate;
      return { detail: "slow", events: 0 };
    });
    const first = h.svc.trigger(job(), "manual");
    const second = await h.svc.trigger(job(), "scheduled").done;
    expect(second.status).toBe("skipped");
    expect(h.svc.isRunning("j")).toBe(true);
    release();
    expect((await first.done).status).toBe("success");
    expect(
      h.svc
        .runs("j")
        .map((r) => r.status)
        .sort(),
    ).toEqual(["skipped", "success"]);
    expect(h.ran).toEqual(["j:manual"]);
  });

  it("allows overlapping runs with concurrency parallel", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const h = harness([job({ concurrency: "parallel" })], async () => {
      await gate;
      return { detail: "", events: 0 };
    });
    const a = h.svc.trigger(job({ concurrency: "parallel" }), "manual");
    const b = h.svc.trigger(job({ concurrency: "parallel" }), "manual");
    release();
    expect([(await a.done).status, (await b.done).status]).toEqual(["success", "success"]);
  });

  it("records failures with the error message", async () => {
    const h = harness([job()], async () => Promise.reject(new Error("boom")));
    const rec = await h.svc.trigger(job(), "manual").done;
    expect(rec).toMatchObject({ status: "fail", detail: "boom" });
  });

  it("does not replay missed runs after downtime unless catchUp is set", async () => {
    const plain = harness([job()]);
    plain.svc.tick(T0);
    expect(plain.svc.tick(T0 + 5 * 3_600_000)).toEqual([]);
    expect(plain.svc.nextRunAt(job())).toBe(T0 + 6 * 3_600_000);
    const caught = harness([job({ catchUp: true })]);
    caught.svc.tick(T0);
    expect(caught.svc.tick(T0 + 5 * 3_600_000)).toEqual(["j"]);
    await caught.svc.idle();
    expect(caught.ran).toEqual(["j:scheduled"]);
    expect(caught.svc.tick(T0 + 5 * 3_600_000 + 1000)).toEqual([]);
  });

  it("keeps schedule state across service instances on the same store", () => {
    const store = new Store();
    const make = () => new CronService(store, { list: () => [job()], now: () => T0, execute: async () => ({ detail: "", events: 0 }) });
    make().tick(T0);
    expect(make().tick(T0 + 3_600_000)).toEqual(["j"]);
  });

  it("temporary quest jobs fire on their interval and can be dropped", async () => {
    const h = harness([]);
    h.svc.ensure({ questId: "q1", stepId: "wait", every: "60s", probe: "x.y", with: {} });
    h.svc.ensure({ questId: "q1", stepId: "wait", every: "60s", probe: "x.y", with: {} });
    expect(h.svc.tempJobs()).toHaveLength(1);
    expect(h.svc.tick(T0 + 1000)).toEqual([]);
    expect(h.svc.tick(T0 + 61_000)).toEqual(["quest:q1:wait"]);
    await h.svc.idle();
    expect(h.svc.runs("quest:q1:wait")[0]).toMatchObject({ trigger: "quest", status: "success" });
    h.svc.drop("q1", "wait");
    expect(h.svc.tempJobs()).toHaveLength(0);
    expect(h.svc.tick(T0 + 200_000)).toEqual([]);
  });
});
