import { describe, expect, it } from "bun:test";
import { JOB_WATCH } from "../jobs/kinds.js";
import { JobWorker } from "../jobs/worker.js";
import { Store } from "../store/index.js";
import { backgroundKey } from "./records.js";
import { type WatchOutcome, WatchService } from "./service.js";

const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);
const OK: WatchOutcome = { detail: "ok", events: 0, state: undefined, done: false, silent: false };

function harness(execute: (n: number) => Promise<WatchOutcome> = async () => OK, maxFailures = 3) {
  const store = new Store();
  const clock = { now: T0 };
  let calls = 0;
  const svc = new WatchService(store, {
    execute: () => execute(++calls),
    active: () => true,
    now: () => clock.now,
    maxFailures,
  });
  return { store, svc, clock, calls: () => calls };
}

const base = { watcherId: "w", params: { a: "1" }, origin: "agent" as const, everyMs: 30_000 };

describe("WatchService scheduling", () => {
  it("runs instances when due and keeps the interval", async () => {
    const { svc, clock, calls } = harness();
    svc.add({ ...base });
    expect(svc.tick()).toHaveLength(1);
    await svc.idle();
    clock.now += 10_000;
    expect(svc.tick()).toHaveLength(0);
    clock.now += 20_000;
    expect(svc.tick()).toHaveLength(1);
    await svc.idle();
    expect(calls()).toBe(2);
    const inst = svc.records.list()[0];
    expect(inst?.runs).toBe(2);
    expect(svc.records.runs(inst?.id ?? "").map((r) => r.status)).toEqual(["success", "success"]);
  });

  it("does not start an overlapping run", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const { svc, clock } = harness(async () => {
      await gate;
      return OK;
    });
    svc.add({ ...base });
    expect(svc.tick()).toHaveLength(1);
    clock.now += 60_000;
    expect(svc.tick()).toHaveLength(0);
    release();
    await svc.idle();
  });

  it("persists state and keeps it when the script returns none", async () => {
    const { svc, clock } = harness(async (n) => ({ ...OK, state: n === 1 ? { seen: 3 } : undefined }));
    svc.add({ ...base });
    svc.tick();
    await svc.idle();
    clock.now += 31_000;
    svc.tick();
    await svc.idle();
    expect(svc.records.list()[0]?.state).toEqual({ seen: 3 });
  });

  it("expires on-demand instances after the ttl", async () => {
    const { svc, clock, calls } = harness();
    svc.add({ ...base, expiresAt: T0 + 60_000 });
    svc.tick();
    await svc.idle();
    clock.now += 61_000;
    expect(svc.tick()).toHaveLength(0);
    expect(svc.records.list()[0]).toMatchObject({ status: "expired", stopReason: "ttl elapsed" });
    expect(calls()).toBe(1);
  });

  it("stops when the script reports done", async () => {
    const { svc } = harness(async () => ({ ...OK, done: true }));
    svc.add({ ...base });
    svc.tick();
    await svc.idle();
    const inst = svc.records.list()[0];
    expect(inst).toMatchObject({ status: "stopped", stopReason: "done" });
    expect(svc.records.runs(inst?.id ?? "")[0]?.status).toBe("done");
  });

  it("records failures and fails the instance after consecutive errors", async () => {
    const { svc, clock } = harness(async () => {
      throw new Error("boom");
    });
    svc.add({ ...base });
    for (let i = 0; i < 3; i++) {
      svc.tick();
      await svc.idle();
      clock.now += 31_000;
    }
    const inst = svc.records.list()[0];
    expect(inst).toMatchObject({ status: "failed", lastError: "boom", failures: 3 });
    expect(svc.tick()).toHaveLength(0);
  });

  it("resets the failure count after a success", async () => {
    const { svc, clock } = harness(async (n) => {
      if (n === 1) throw new Error("once");
      return OK;
    });
    svc.add({ ...base });
    svc.tick();
    await svc.idle();
    clock.now += 31_000;
    svc.tick();
    await svc.idle();
    expect(svc.records.list()[0]).toMatchObject({ status: "active", failures: 0, lastError: null });
  });

  it("schedules a job when an instance is created or resumed", () => {
    const store = new Store();
    const armed: string[] = [];
    const svc = new WatchService(store, {
      execute: async () => OK,
      active: () => true,
      now: () => T0,
      scheduleNext: (inst) => armed.push(inst.id),
    });
    const { instance, created } = svc.add({ ...base });
    expect(created).toBe(true);
    expect(armed).toEqual([instance.id]);
    svc.stop(instance.id);
    armed.length = 0;
    svc.resume(instance.id, null);
    expect(armed).toEqual([instance.id]);
  });

  it("deduplicates identical on-demand instances and refreshes their ttl", () => {
    const { svc } = harness();
    const a = svc.add({ ...base, expiresAt: T0 + 1000 });
    const b = svc.add({ ...base, expiresAt: T0 + 9000 });
    expect(b.created).toBe(false);
    expect(b.instance.id).toBe(a.instance.id);
    expect(b.instance.expiresAt).toBe(T0 + 9000);
    expect(svc.add({ ...base, sessionId: "ses_1" }).created).toBe(true);
  });

  it("removes on-demand instances and only stops background ones", () => {
    const { svc } = harness();
    const a = svc.add({ ...base }).instance;
    svc.remove(a.id);
    expect(svc.records.get(a.id)).toBeUndefined();
    svc.reconcile([{ watcherId: "w", params: { a: "1" }, everyMs: 30_000 }]);
    const bg = svc.records.list()[0];
    svc.remove(bg?.id ?? "");
    expect(svc.records.list()[0]).toMatchObject({ status: "stopped", stopReason: "stopped by user" });
  });
});

describe("WatchService background reconcile", () => {
  const spec = { watcherId: "w", params: { ns: "a" }, everyMs: 60_000 };

  it("is idempotent, updates cadence and drops removed entries", () => {
    const { svc } = harness();
    expect(svc.reconcile([spec])).toEqual({ created: 1, removed: 0, revived: 0 });
    expect(svc.reconcile([spec])).toEqual({ created: 0, removed: 0, revived: 0 });
    expect(svc.records.list()).toHaveLength(1);
    expect(svc.records.list()[0]).toMatchObject({ origin: "background", expiresAt: null, key: backgroundKey("w", { ns: "a" }) });
    svc.reconcile([{ ...spec, everyMs: 120_000 }]);
    expect(svc.records.list()[0]?.everyMs).toBe(120_000);
    expect(svc.reconcile([])).toEqual({ created: 0, removed: 1, revived: 0 });
    expect(svc.records.list()).toHaveLength(0);
  });

  it("revives failed instances, keeps user-stopped ones stopped and leaves on-demand ones alone", async () => {
    const { svc, clock } = harness(async () => {
      throw new Error("down");
    }, 1);
    svc.add({ ...base });
    svc.reconcile([spec]);
    svc.tick();
    await svc.idle();
    clock.now += 61_000;
    const bg = svc.records.list().find((i) => i.origin === "background");
    if (bg !== undefined) svc.records.setStatus(bg.id, "failed", "forced", clock.now);
    expect(svc.records.list().filter((i) => i.status === "failed")).toHaveLength(2);
    const summary = svc.reconcile([spec]);
    expect(summary.revived).toBe(1);
    const instances = svc.records.list();
    expect(instances.find((i) => i.origin === "background")?.status).toBe("active");
    expect(instances.find((i) => i.origin === "agent")?.status).toBe("failed");
    svc.stop(bg?.id ?? "", "stopped by user");
    svc.reconcile([spec]);
    expect(svc.records.byKey(backgroundKey("w", { ns: "a" }))?.status).toBe("stopped");
  });

  it("keeps background instances when pruning is off", () => {
    const { svc } = harness();
    svc.reconcile([spec]);
    expect(svc.reconcile([], false)).toEqual({ created: 0, removed: 0, revived: 0 });
    expect(svc.records.list()).toHaveLength(1);
  });

  it("keeps retrying failing background instances instead of failing them", async () => {
    const { svc, clock } = harness(async () => {
      throw new Error("down");
    }, 2);
    svc.reconcile([spec]);
    for (let i = 0; i < 4; i++) {
      svc.tick();
      await svc.idle();
      clock.now += 61_000;
    }
    expect(svc.records.list()[0]).toMatchObject({ status: "active", failures: 3, lastError: "down" });
    for (let i = 0; i < 3; i++) {
      svc.tick();
      await svc.idle();
      clock.now += 61_000;
    }
    expect(svc.records.list()[0]).toMatchObject({ status: "active", failures: 4 });
  });

  it("never expires background instances", async () => {
    const { svc, clock } = harness();
    svc.reconcile([spec]);
    clock.now += 10 * 24 * 3_600_000;
    expect(svc.tick()).toHaveLength(1);
    await svc.idle();
  });
});

describe("WatchService quest binding", () => {
  function withQuest() {
    const h = harness();
    const repoId = h.store.repos.add("/r", "r");
    h.store.quests.insert({ id: "q1", repoId, title: "t", prompt: "p", pipeline: "p", at: 1 });
    return h;
  }

  it("stops quest-bound instances when the quest completes", async () => {
    const { svc, store } = withQuest();
    svc.add({ ...base, questId: "q1" });
    expect(svc.tick()).toHaveLength(1);
    await svc.idle();
    store.quests.patch("q1", { completed: 1 });
    expect(svc.tick()).toHaveLength(0);
    expect(svc.records.list()[0]).toMatchObject({ status: "stopped", stopReason: "quest ended" });
  });

  it("stops quest-bound instances when the quest is terminated and on stopQuest", () => {
    const { svc, store } = withQuest();
    svc.add({ ...base, questId: "q1" });
    svc.add({ ...base, params: { a: "2" }, questId: "q1" });
    expect(svc.stopQuest("q1", "quest stopped")).toBe(2);
    expect(svc.records.list({ status: "active" })).toHaveLength(0);
    svc.add({ ...base, params: { a: "3" }, questId: "q1" });
    store.quests.patch("q1", { terminated: 1 });
    svc.tick();
    expect(svc.records.list({ status: "active" })).toHaveLength(0);
  });

  it("stops instances bound to a quest that no longer exists", () => {
    const { svc } = harness();
    svc.add({ ...base, questId: "ghost" });
    expect(svc.tick()).toHaveLength(0);
    expect(svc.records.list()[0]?.status).toBe("stopped");
  });
});

describe("WatchService on durable jobs", () => {
  function wired() {
    const store = new Store();
    const clock = { now: T0 };
    const flags = { enabled: true };
    const ran: string[] = [];
    const worker = new JobWorker(store, {}, { now: () => clock.now });
    const svc = new WatchService(store, {
      execute: async (inst) => {
        ran.push(`${inst.id}@${String(clock.now - T0)}`);
        return OK;
      },
      active: () => flags.enabled,
      now: () => clock.now,
      scheduleNext: (inst, runAt) => {
        worker.enqueue({ kind: JOB_WATCH, payload: { instanceId: inst.id }, runAt, dedupeKey: `watch:${inst.id}` });
      },
    });
    worker.handle(JOB_WATCH, async (job) => {
      const id = job.payload["instanceId"];
      const inst = typeof id === "string" ? svc.claim(id) : undefined;
      if (inst === undefined) return;
      svc.trigger(inst);
      await svc.idle();
    });
    const step = async (ms: number) => {
      clock.now += ms;
      return worker.tick(clock.now);
    };
    return { store, svc, worker, ran, flags, step };
  }

  it("a created instance runs three times from jobs alone, and a resumed one runs again", async () => {
    const { svc, ran, step, store } = wired();
    const { instance } = svc.add({ ...base });
    const id = instance.id;
    await step(0);
    await step(30_000);
    await step(30_000);
    expect(ran).toEqual([`${id}@0`, `${id}@30000`, `${id}@60000`]);
    expect(store.jobs.byDedupe(`watch:${id}`)?.runAt).toBe(T0 + 90_000);
    svc.stop(id);
    await step(30_000);
    expect(ran).toHaveLength(3);
    expect(store.jobs.byDedupe(`watch:${id}`)).toBeUndefined();
    svc.resume(id, null);
    await step(0);
    expect(ran).toHaveLength(4);
  });

  it("expired instances never run and settle as expired", async () => {
    const { svc, ran, step, store } = wired();
    const { instance } = svc.add({ ...base, expiresAt: T0 + 40_000 });
    await step(0);
    await step(30_000);
    expect(ran).toHaveLength(2);
    await step(30_000);
    expect(ran).toHaveLength(2);
    expect(store.watches.must(instance.id).status).toBe("expired");
    expect(store.jobs.byDedupe(`watch:${instance.id}`)).toBeUndefined();
  });

  it("a disabled watcher is skipped but its job stays armed until it is enabled again", async () => {
    const { svc, ran, step, flags, store } = wired();
    const { instance } = svc.add({ ...base });
    flags.enabled = false;
    await step(0);
    await step(30_000);
    expect(ran).toEqual([]);
    expect(store.jobs.byDedupe(`watch:${instance.id}`)?.runAt).toBe(T0 + 60_000);
    flags.enabled = true;
    await step(30_000);
    expect(ran).toEqual([`${instance.id}@60000`]);
  });

  it("claim ignores unknown ids and settles instances whose quest ended", () => {
    const { svc, store } = wired();
    expect(svc.claim("nope")).toBeUndefined();
    store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
    const { instance } = svc.add({ ...base, questId: "q" });
    store.quests.patch("q", { terminated: 1 });
    expect(svc.claim(instance.id)).toBeUndefined();
    expect(store.watches.must(instance.id).status).toBe("stopped");
  });
});
