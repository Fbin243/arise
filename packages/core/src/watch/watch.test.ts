import { describe, expect, it } from "bun:test";
import { watchHint } from "../engine/watch-hint.js";
import { WatcherSchema } from "../registry/schemas.js";
import { validateWatcher } from "../registry/validate.js";
import { loadRegistriesUnchecked } from "../registry/load.js";
import { Store } from "../store.js";
import { paramEnv, resolveEvery, resolveParams } from "./params.js";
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

describe("watch params", () => {
  const def = WatcherSchema.parse({
    id: "w",
    run: "x.sh",
    params: [{ name: "ns", required: true }, { name: "level", default: "ERROR" }, { name: "opt" }],
  });

  it("applies defaults, requires params and rejects unknown ones", () => {
    expect(resolveParams(def, { ns: "a" })).toEqual({ ok: true, params: { ns: "a", level: "ERROR" } });
    expect(resolveParams(def, {}).ok).toBe(false);
    const bad = resolveParams(def, { ns: "a", nope: "x" });
    expect(bad.ok ? "" : bad.error).toContain("unknown parameter nope");
  });

  it("validates durations and maps params to env", () => {
    expect(resolveEvery("30s")).toEqual({ ok: true, ms: 30_000 });
    expect(resolveEvery("2s").ok).toBe(false);
    expect(resolveEvery("soon").ok).toBe(false);
    expect(paramEnv({ ns: "a", level: "E" })).toEqual({ ARISE_PARAM_NS: "a", ARISE_PARAM_LEVEL: "E" });
  });

  it("flags background entries that miss required params", () => {
    const w = WatcherSchema.parse({ id: "w", run: "x.sh", params: [{ name: "ns", required: true }], background: [{ params: {} }] });
    const problems = validateWatcher(w, loadRegistriesUnchecked([]).registries);
    expect(problems.join()).toContain("background[0]");
  });
});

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
    h.store.db.prepare("INSERT INTO repos(id, path, name, created_at) VALUES ('r','/r','r',1)").run();
    h.store.db.prepare("INSERT INTO quests(id, repo_id, title, prompt, created_at, updated_at) VALUES ('q1','r','t','p',1,1)").run();
    return h;
  }

  it("stops quest-bound instances when the quest completes", async () => {
    const { svc, store } = withQuest();
    svc.add({ ...base, questId: "q1" });
    expect(svc.tick()).toHaveLength(1);
    await svc.idle();
    store.db.prepare("UPDATE quests SET completed = 1 WHERE id = 'q1'").run();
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
    store.db.prepare("UPDATE quests SET terminated = 1 WHERE id = 'q1'").run();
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

describe("watch hint", () => {
  it("lists enabled watchers and the quest-bound command, and is empty without any", () => {
    const entry = (id: string, enabled: boolean) => {
      const value = WatcherSchema.parse({ id, run: "x.sh", description: "does things", params: [{ name: "ns", required: true }] });
      return { id, source: "user" as const, path: "", enabled, value };
    };
    const reg = new Map([
      ["on", entry("on", true)],
      ["off", entry("off", false)],
    ]);
    const text = watchHint(reg, "q-1");
    expect(text).toContain("- on: does things (params: ns*; expires after 120m)");
    expect(text).not.toContain("- off");
    expect(text).toContain("arise watch add <watcher> --param key=value --quest q-1");
    expect(watchHint(new Map(), "q-1")).toBe("");
  });
});
