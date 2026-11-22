import { describe, expect, it } from "bun:test";
import { Store } from "../store/index.js";
import { backoffFactor } from "./health.js";
import { type WatchOutcome, WatchService } from "./service.js";

const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);
const OK: WatchOutcome = { detail: "ok", events: 0, state: undefined, done: false, silent: false };
const MIN = 60_000;

function harness() {
  const store = new Store();
  const clock = { now: T0 };
  const mode = { fail: false, active: true };
  const svc = new WatchService(store, {
    execute: async () => {
      if (mode.fail) throw new Error("connection refused");
      return OK;
    },
    active: () => mode.active,
    now: () => clock.now,
    maxFailures: 3,
  });
  return { svc, clock, mode };
}

async function run(h: ReturnType<typeof harness>, times: number, step = MIN): Promise<void> {
  for (let i = 0; i < times; i++) {
    h.svc.tick();
    await h.svc.idle();
    h.clock.now += step;
  }
}

describe("watcher health", () => {
  it("flags a background watcher without a success for three intervals, once, then recovers", async () => {
    const h = harness();
    const spec = { watcherId: "w", params: {}, everyMs: MIN };
    h.svc.reconcile([spec]);
    await run(h, 2);
    expect(h.svc.checkHealth(3, h.clock.now)).toEqual([]);
    h.mode.fail = true;
    await run(h, 8, 5 * MIN);
    const first = h.svc.checkHealth(3, h.clock.now);
    expect(first.map((c) => c.change)).toEqual(["unhealthy"]);
    expect(first[0]?.health.state).toBe("failing");
    expect(first[0]?.health.detail).toContain("connection refused");
    expect(h.svc.checkHealth(3, h.clock.now)).toEqual([]);
    h.mode.fail = false;
    await run(h, 40, MIN);
    const second = h.svc.checkHealth(3, h.clock.now);
    expect(second.map((c) => c.change)).toEqual(["recovered"]);
    expect(h.svc.checkHealth(3, h.clock.now)).toEqual([]);
  });

  it("flags an on-demand watcher that failed", async () => {
    const h = harness();
    h.mode.fail = true;
    const { instance } = h.svc.add({ watcherId: "w", params: {}, origin: "user", everyMs: MIN });
    await run(h, 4);
    expect(h.svc.records.must(instance.id).status).toBe("failed");
    const changes = h.svc.checkHealth(3, h.clock.now);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.health.state).toBe("failed");
    h.svc.resume(instance.id, h.clock.now + 60 * MIN);
    h.mode.fail = false;
    await run(h, 1);
    expect(h.svc.checkHealth(3, h.clock.now).map((c) => c.change)).toEqual(["recovered"]);
  });

  it("ignores watchers whose definition is disabled", async () => {
    const h = harness();
    h.svc.reconcile([{ watcherId: "w", params: {}, everyMs: MIN }]);
    h.mode.active = false;
    h.clock.now += 60 * MIN;
    expect(h.svc.checkHealth(3, h.clock.now)).toEqual([]);
  });

  it("revives a failed background watcher after its backoff", () => {
    const h = harness();
    h.svc.reconcile([{ watcherId: "w", params: {}, everyMs: MIN }]);
    const [i] = h.svc.records.list();
    h.svc.records.failure(i?.id ?? "", "boom", h.clock.now);
    h.svc.records.failure(i?.id ?? "", "boom", h.clock.now);
    h.svc.records.failure(i?.id ?? "", "boom", h.clock.now);
    h.svc.records.setStatus(i?.id ?? "", "failed", "3 consecutive failures", h.clock.now);
    h.svc.checkHealth(3, h.clock.now);
    expect(h.svc.records.must(i?.id ?? "").status).toBe("failed");
    h.svc.checkHealth(3, h.clock.now + 10 * MIN);
    expect(h.svc.records.must(i?.id ?? "").status).toBe("active");
  });

  it("backs failing background watchers off up to sixteen times", () => {
    expect([0, 2, 3, 4, 5, 9].map(backoffFactor)).toEqual([1, 1, 2, 4, 8, 16]);
  });
});
