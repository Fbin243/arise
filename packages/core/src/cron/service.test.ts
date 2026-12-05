import { describe, expect, it } from "bun:test";
import { Store } from "../store/index.js";
import { type ExecResult, type JobSpec, CronService } from "./service.js";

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
    then: { uses: "pipeline.start", with: { pipeline: "p" } },
    deliver: [],
    path: undefined,
    repoId: undefined,
    template: false,
    ...over,
  };
}

function settleWith(svc: () => CronService, run: () => Promise<ExecResult>, id: string): void {
  void run().then(
    (r) => svc().settle(id, "success", r.detail, r.events),
    (e: unknown) => svc().settle(id, "fail", e instanceof Error ? e.message : String(e), 0),
  );
}

function harness(jobs: JobSpec[], exec: (j: JobSpec) => Promise<ExecResult> = async () => ({ detail: "ok", events: 1 })) {
  const store = new Store();
  const ran: string[] = [];
  const svc: CronService = new CronService(store, {
    list: () => jobs,
    now: () => T0,
    dispatch: (j, trigger, id) => {
      ran.push(`${j.key}:${trigger}`);
      settleWith(
        () => svc,
        () => exec(j),
        id,
      );
    },
  });
  return { store, svc, ran };
}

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

  it("fire reschedules first, skips a run that is late beyond the window unless catchUp, and records the run", async () => {
    const scheduled: number[] = [];
    const make = (j: JobSpec, at: number) => {
      const svc: CronService = new CronService(new Store(), {
        list: () => [j],
        now: () => at,
        dispatch: (_j, _t, id) =>
          settleWith(
            () => svc,
            async () => ({ detail: "ok", events: 0 }),
            id,
          ),
        scheduleNext: (_j, runAt) => scheduled.push(runAt),
      });
      return svc;
    };
    const plain = make(job(), T0);
    plain.arm(job(), T0);
    expect(plain.fire(job(), T0 + 3_600_000)).toBeDefined();
    await plain.idle();
    expect(plain.runs("j")).toHaveLength(1);
    expect(scheduled).toEqual([T0 + 3_600_000, T0 + 7_200_000]);
    const stale = make(job(), T0);
    stale.arm(job(), T0);
    expect(stale.fire(job(), T0 + 5 * 3_600_000)).toBeUndefined();
    expect(stale.runs("j")).toEqual([]);
    expect(stale.nextRunAt(job())).toBe(T0 + 6 * 3_600_000);
    const caught = make(job({ catchUp: true }), T0);
    caught.arm(job({ catchUp: true }), T0);
    expect(caught.fire(job({ catchUp: true }), T0 + 5 * 3_600_000)).toBeDefined();
    await caught.idle();
    expect(caught.runs("j")).toHaveLength(1);
  });

  it("a run stays running until it is settled, even by another service instance after a restart", () => {
    const store = new Store();
    const first = new CronService(store, { list: () => [job()], now: () => T0, dispatch: () => undefined });
    const { runId } = first.trigger(job(), "manual");
    expect(first.runs("j")[0]).toMatchObject({ id: runId, status: "running" });
    const second = new CronService(store, { list: () => [job()], now: () => T0 + 5, dispatch: () => undefined });
    second.settle(runId, "success", "late", 2);
    second.settle(runId, "fail", "ignored", 0);
    expect(second.runs("j")[0]).toMatchObject({ status: "success", detail: "late", events: 2 });
    first.settle(runId, "fail", "ignored", 0);
    expect(second.runs("j")[0]?.status).toBe("success");
  });

  it("a dispatch that throws fails the run at once", async () => {
    const store = new Store();
    const svc = new CronService(store, {
      list: () => [job()],
      now: () => T0,
      dispatch: () => {
        throw new Error("no trigger");
      },
    });
    expect(await svc.trigger(job(), "manual").done).toMatchObject({ status: "fail", detail: "no trigger" });
    expect(svc.isRunning("j")).toBe(false);
  });

  it("keeps schedule state across service instances on the same store", () => {
    const store = new Store();
    const make = () => new CronService(store, { list: () => [job()], now: () => T0, dispatch: () => undefined });
    make().tick(T0);
    expect(make().tick(T0 + 3_600_000)).toEqual(["j"]);
  });

  it("arms the next occurrence as a scheduled job time", () => {
    const h = harness([job()]);
    expect(h.svc.arm(job(), T0)).toBe(T0 + 3_600_000);
    expect(h.svc.nextRunAt(job())).toBe(T0 + 3_600_000);
  });

  it("ignores a stale scheduled fire when the job no longer has a schedule", async () => {
    const scheduled = job({ scheduleText: "in 10s" });
    const manual = job({ scheduleText: undefined });
    const h = harness([manual]);
    expect(h.svc.arm(scheduled)).toBe(T0 + 10_000);
    const fired = h.svc.fire(manual, T0 + 10_001);
    await h.svc.idle();
    expect(fired).toBeUndefined();
    expect(h.svc.runs("j")).toEqual([]);
    expect(h.ran).toEqual([]);
  });

  it("re-arms the same schedule after removal and preserves state and runs", async () => {
    const scheduled = job({ scheduleText: "in 10s" });
    const manual = job({ scheduleText: undefined });
    const h = harness([manual]);
    expect(h.svc.arm(scheduled)).toBe(T0 + 10_000);
    const previous = await h.svc.trigger(scheduled, "manual").done;
    h.svc.setScriptState("j", { cursor: "saved" });
    const running = h.svc.fire(scheduled, T0 + 10_000);
    if (running === undefined) throw new Error("expected the scheduled run to start");
    expect(h.store.cron.state("j")?.done).toBe(1);

    expect(h.svc.arm(manual, T0 + 11_000)).toBeNull();
    expect(h.store.cron.state("j")).toMatchObject({ schedule: null, next_run_at: null, last_run_at: T0, done: 0 });
    expect(h.svc.scriptState("j")).toEqual({ cursor: "saved" });
    expect(h.svc.runs("j")).toEqual([expect.objectContaining({ id: running.runId, trigger: "scheduled", status: "running" }), previous]);
    expect(await running.done).toMatchObject({ status: "success" });
    expect(h.svc.arm(scheduled, T0 + 12_000)).toBe(T0 + 22_000);
    expect(h.svc.nextRunAt(scheduled)).toBe(T0 + 22_000);
    expect(h.store.cron.state("j")?.last_run_at).toBe(T0);
    expect(h.svc.scriptState("j")).toEqual({ cursor: "saved" });
  });

  it("start arms the next run without firing", () => {
    const h = harness([job()]);
    h.svc.start();
    expect(h.ran).toEqual([]);
    expect(h.svc.nextRunAt(job())).toBe(T0 + 3_600_000);
  });
});
