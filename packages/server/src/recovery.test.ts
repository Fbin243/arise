import { describe, expect, it } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PAUSE_KEY } from "@arise/core";
import { runDoctor } from "./doctor.js";
import { setup as baseSetup } from "./test-support.js";
import { Watchdog } from "./watchdog.js";

const FLOW = [
  "id: flow",
  "steps:",
  "  - { id: a, kind: notify, with: { text: one } }",
  "  - { id: b, kind: shell, needs: [a], with: { run: b } }",
  "  - { id: c, kind: notify, needs: [b], with: { text: three } }",
].join("\n");

const WATCHER = "id: pods\nrun: pods.sh\nevery: 1m\nparams: []\nbackground:\n  - { params: {} }\n";

function setup(opts: Parameters<typeof baseSetup>[0] = {}, files: Record<string, string> = {}) {
  const ctx = baseSetup(opts, undefined, { "pipelines/flow.yaml": FLOW, ...files });
  ctx.engine.reloadAll();
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await ctx.app.request(`/api${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const doctor = { stopFile: join(ctx.dir, "STOP"), startedAt: Date.now() - 120_000, exists: existsSync };
  return { ...ctx, api, doctor };
}

async function failedQuest(opts: Parameters<typeof baseSetup>[0] = { shellResults: [false, true, true] }) {
  const s = setup(opts);
  const id = await s.engine.quest(s.rt.name, "ship it", { pipeline: "flow" });
  await s.rt.dispatcher.idle();
  return { ...s, id };
}

describe("recovery API", () => {
  it("retry resumes from the failed step and fromStart restarts", async () => {
    const s = await failedQuest();
    expect(s.engine.steps(s.id).map((x) => x.status)).toEqual(["success", "fail", "pending"]);
    expect((await s.api("POST", `/quests/${s.id}/retry`, {})).status).toBe(200);
    await s.rt.dispatcher.idle();
    expect(s.fake.notes.filter((n) => n.text === "one")).toHaveLength(1);
    expect(s.engine.store.mustQuest(s.id).completed).toBe(1);
    s.engine.store.db.prepare("UPDATE quests SET completed = 0 WHERE id = ?").run(s.id);
    await s.api("POST", `/quests/${s.id}/retry`, { fromStart: true });
    await s.rt.dispatcher.idle();
    expect(s.fake.notes.filter((n) => n.text === "one")).toHaveLength(2);
  });

  it("skips, retries and goes to steps and records timeline events", async () => {
    const s = await failedQuest({ shellResults: [false] });
    expect((await s.api("POST", `/quests/${s.id}/steps/zzz/retry`)).status).toBeGreaterThanOrEqual(400);
    expect((await s.api("POST", `/quests/${s.id}/steps/b/skip`, { reason: "verified manually" })).status).toBe(200);
    await s.rt.dispatcher.idle();
    expect(s.engine.store.mustQuest(s.id).completed).toBe(1);
    const kinds = s.engine.store.events(s.id).map((e) => e.kind);
    expect(kinds).toContain("skip");
    const detail = s.engine.detail(s.id);
    expect(detail?.steps.find((x) => x.id === "b")?.detail).toBe("skipped: verified manually");
  });

  it("goto resets the step and its dependents", async () => {
    const s = await failedQuest({ shellResults: [true] });
    s.engine.store.db.prepare("UPDATE quests SET completed = 0 WHERE id = ?").run(s.id);
    expect((await s.api("POST", `/quests/${s.id}/steps/b/goto`, { text: "again" })).status).toBe(200);
    await s.rt.dispatcher.idle();
    expect(s.fake.notes.filter((n) => n.text === "three")).toHaveLength(2);
    expect(s.engine.store.events(s.id).map((e) => e.kind)).toContain("goto");
  });

  it("edits facts as JSON", async () => {
    const s = await failedQuest();
    s.engine.store.setFact(s.id, "old", 1);
    const r = await s.api("PUT", `/quests/${s.id}/facts`, { facts: { old: null, fresh: "x" } });
    expect(r.json.changed).toEqual(["-old", "+fresh"]);
    expect(s.engine.store.fact(s.id, "fresh")).toBe("x");
    expect((await s.api("PUT", `/quests/${s.id}/facts`, { facts: [] })).status).toBe(400);
    expect((await s.api("PUT", `/quests/nope/facts`, { facts: {} })).status).toBe(500);
  });

  it("refuses controls on a finished quest", async () => {
    const s = await failedQuest({ shellResults: [true] });
    expect(s.engine.store.mustQuest(s.id).completed).toBe(1);
    const r = await s.api("POST", `/quests/${s.id}/steps/a/retry`);
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(String(r.json.error)).toContain("already finished");
  });

  it("exposes pause state and step progress in the quest detail", async () => {
    const s = await failedQuest();
    s.engine.store.setFact(s.id, PAUSE_KEY, {
      reason: "quota",
      step: "b",
      detail: "insufficient_quota",
      until: Date.now() + 60_000,
      at: Date.now(),
    });
    s.engine.store.db.prepare("UPDATE quests SET needs_human = 0 WHERE id = ?").run(s.id);
    const detail = s.engine.detail(s.id);
    expect(detail?.pause).toMatchObject({ reason: "quota", step: "b" });
    expect(detail?.status).toBe("paused");
    expect(detail?.steps[1]).toMatchObject({ id: "b", needs: ["a"], status: "fail", timeoutMin: 90, retries: 0 });
  });
});

describe("watchdog and doctor", () => {
  it("reminds about a blocked quest and emits an event", async () => {
    const s = await failedQuest();
    const dog = new Watchdog(s.engine, s.doctor);
    const later = Date.now() + 2 * 3_600_000;
    const summary = await dog.scan(later);
    expect(summary.findings).toBe(1);
    expect(s.fake.notes.at(-1)).toMatchObject({ kind: "needs_human", questId: s.id });
    expect(s.engine.store.recentEvents(5).some((e) => e.name === "arise.quest.reminder")).toBe(true);
    expect(s.engine.store.events(s.id).map((e) => e.kind)).toContain("watchdog");
    expect((await dog.scan(later + 60_000)).findings).toBe(0);
  });

  it("alerts once when a watcher turns unhealthy and once when it recovers", async () => {
    const mode = { fail: true };
    const s = setup(
      { script: () => (mode.fail ? { exitCode: 1, stderr: "refused" } : { stdout: "[SILENT]" }) },
      { "watchers/pods.yaml": WATCHER },
    );
    s.engine.reloadAll();
    const dog = new Watchdog(s.engine, s.doctor);
    let at = Date.now();
    for (let i = 0; i < 6; i++) {
      s.engine.watches.tick(at);
      await s.engine.watches.idle();
      at += 61_000;
    }
    const first = await dog.scan(at + 10 * 60_000);
    expect(first.watchers).toBe(1);
    const unhealthy = s.engine.store.recentEvents(10).filter((e) => e.name === "arise.watcher.unhealthy");
    expect(unhealthy).toHaveLength(1);
    expect(s.fake.notes.filter((n) => n.title === "watcher pods")).toHaveLength(1);
    expect((await dog.scan(at + 11 * 60_000)).watchers).toBe(0);
    const view = await s.api("GET", "/watches");
    const item = (view.json.items as { unhealthyAt: number | null; health: { state: string } }[])[0];
    expect(item?.unhealthyAt).not.toBeNull();
    expect(item?.health.state).toBeDefined();
    mode.fail = false;
    const [instance] = s.engine.watches.records.list();
    s.engine.watches.trigger(instance as NonNullable<typeof instance>);
    await s.engine.watches.idle();
    expect((await dog.scan(Date.now())).watchers).toBe(1);
    expect(s.engine.store.recentEvents(10).some((e) => e.name === "arise.watcher.recovered")).toBe(true);
  });

  it("serves the doctor report and flags the global stop", async () => {
    const s = setup();
    const ok = await s.api("GET", "/health/doctor");
    expect(ok.status).toBe(200);
    const report = ok.json as { status: string; checks: { id: string; status: string }[] };
    expect(report.checks.map((c) => c.id)).toEqual([
      "daemon",
      "database",
      "disk",
      "runtime",
      "stuck",
      "waiting",
      "watchers",
      "registry",
      "stop",
    ]);
    expect(report.checks.find((c) => c.id === "database")?.status).toBe("ok");
    writeFileSync(join(s.dir, "STOP"), "1");
    const halted = await runDoctor(s.engine, s.doctor);
    expect(halted.status).toBe("warn");
    expect(halted.checks.find((c) => c.id === "stop")?.status).toBe("warn");
  });

  it("fails the doctor when the agent runtime is unreachable, and notifies once", async () => {
    const s = setup();
    s.fake.ports.runtime.ping = () => Promise.reject(new Error("connect ECONNREFUSED"));
    const dog = new Watchdog(s.engine, s.doctor);
    const first = await dog.scan();
    expect(first.doctor).toBe("fail");
    const alerts = () => s.fake.notes.filter((n) => n.title === "arise doctor").length;
    expect(alerts()).toBe(1);
    await dog.scan();
    expect(alerts()).toBe(1);
    s.fake.ports.runtime.ping = () => Promise.resolve();
    expect((await dog.scan()).doctor).toBe("ok");
    expect(alerts()).toBe(2);
  });

  it("flags quests that are stuck", async () => {
    const s = await failedQuest();
    s.engine.store.db.prepare("UPDATE quests SET needs_human = 0 WHERE id = ?").run(s.id);
    s.engine.store.setStep(s.id, "b", "running");
    const report = await runDoctor(s.engine, s.doctor, Date.now() + 10 * 60_000);
    expect(report.checks.find((c) => c.id === "stuck")?.status).toBe("fail");
    expect(report.status).toBe("fail");
  });

  it("resumes a quest interrupted by a restart through engine.recover", async () => {
    const s = await failedQuest({ shellResults: [true] });
    s.engine.store.db.prepare("UPDATE quests SET completed = 0 WHERE id = ?").run(s.id);
    s.engine.store.setStep(s.id, "b", "running");
    s.engine.store.setStep(s.id, "c", "pending");
    await s.engine.recover();
    await s.rt.dispatcher.idle();
    expect(s.engine.store.mustQuest(s.id).completed).toBe(1);
    expect(s.fake.notes.filter((n) => n.text === "one")).toHaveLength(1);
  });
});
