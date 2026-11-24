import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUN, pump, setup } from "./automation-support.js";
import { findCron } from "./cron-jobs.js";
import type { QuestService } from "./quest-service.js";

describe("recurring cron on durable jobs", () => {
  const CRON = "cron/beat.yaml";
  const BEAT = "schedule: every 1s\nthen: { uses: event.emit, with: { event: custom.beat, payload: { n: '{{job}}' } } }\n";
  const beats = (engine: QuestService) => engine.store.events.bus(["custom.beat"], 0).length;
  let clock = 0;
  const advance = async (engine: QuestService, n: number) => {
    const real = Date.now;
    if (clock === 0) clock = real();
    Date.now = () => clock;
    try {
      for (let i = 0; i < n; i++) {
        clock += 1500;
        engine.outbox.drain();
        await engine.worker.tick(clock);
        await engine.worker.idle();
        await engine.automation.cron.idle();
      }
    } finally {
      Date.now = real;
    }
  };

  it("fires three occurrences from jobs alone through the trigger engine, then survives a restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-cron-"));
    const dbPath = join(dir, "arise.db");
    const first = setup({ [CRON]: BEAT }, { dbPath, dir });
    await first.engine.recover();
    await advance(first.engine, 3);
    expect(beats(first.engine)).toBe(3);
    expect(first.engine.store.jobs.byDedupe("cron:beat")).toBeDefined();
    expect(first.engine.store.triggers.get("cron:beat")?.source).toBe("cron:beat");
    first.engine.close();
    const second = setup({ [CRON]: BEAT }, { dbPath, dir });
    await second.engine.recover();
    await advance(second.engine, 2);
    expect(beats(second.engine)).toBe(5);
    expect(second.engine.store.jobs.failed()).toEqual([]);
    second.engine.close();
  });

  it("one durable cron event feeds the hidden trigger, a yaml trigger and a wait subscription, also after a restart before dispatch", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-cron-replay-"));
    const dbPath = join(dir, "arise.db");
    const files = {
      [CRON]:
        "schedule: every 1h\nthen: { uses: event.emit, with: { event: custom.beat, payload: { day: '{{date}}', job: '{{ event.job }}', name: '{{ eventName }}', source: '{{ eventSource }}' } } }\n",
      "triggers/mirror.yaml":
        'when: cron.beat\nthen:\n  uses: event.emit\n  with:\n    event: custom.mirror\n    payload:\n      who: "{{ event.job }}"\n',
    };
    const first = setup(files, { dbPath, dir });
    const store = first.engine.store;
    store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
    store.subscriptions.add({ questId: "q", stepId: "w", eventName: "cron.beat", matchExpr: {}, cursor: 0 });
    store.cron.insertRun({
      id: "run1",
      jobKey: "beat",
      jobId: "beat",
      trigger: "scheduled",
      status: "running",
      startedAt: 1,
      finishedAt: null,
      detail: "",
    });
    const stored = store.events.add({
      name: "cron.beat",
      payload: { job: "beat", key: "beat", trigger: "scheduled", runId: "run1", date: "2026-01-02", time: "2026-01-02T03:04:05.000Z" },
      source: "cron:beat",
    });
    expect(store.events.unpublished()).toHaveLength(1);
    first.engine.close();
    const second = setup(files, { dbPath, dir });
    await second.engine.recover();
    await advance(second.engine, 2);
    const out = (name: string) => second.engine.store.events.bus([name], 0).map((e) => e.payload);
    expect(out("custom.beat")).toEqual([{ day: "2026-01-02", job: "beat", name: "cron.beat", source: "cron:beat" }]);
    expect(out("custom.mirror")).toEqual([{ who: "beat" }]);
    expect(second.engine.store.subscriptions.matching("cron.beat")[0]?.cursor).toBeGreaterThan(0);
    expect(second.engine.automation.cron.runs("beat")[0]).toMatchObject({ id: "run1", status: "success", events: 1 });
    expect(second.engine.store.triggers.runOf("cron:beat", stored?.id ?? "")?.status).toBe("done");
    expect(second.engine.store.triggers.runOf("mirror", stored?.id ?? "")?.status).toBe("done");
    second.engine.close();
  });

  it("a manual run resolves through the durable job and records a failing action as a failed run", async () => {
    const { engine } = setup({
      [CRON]: "schedule: every 1h\nthen: { uses: event.emit, with: { event: custom.beat, payload: { n: '{{job}}' } } }\n",
      "cron/bad.yaml": "then: { uses: nope.such, with: {} }\n",
    });
    const ok = findCron(engine.config, "beat");
    const bad = findCron(engine.config, "bad");
    if (ok === undefined || bad === undefined) throw new Error("jobs");
    const first = engine.automation.cron.trigger(ok, "manual");
    const second = engine.automation.cron.trigger(bad, "manual");
    expect(engine.automation.cron.runs("beat")[0]?.status).toBe("running");
    await pump(engine);
    expect(await first.done).toMatchObject({ status: "success", events: 1 });
    expect(await second.done).toMatchObject({ status: "fail" });
    expect(engine.store.jobs.failed()).toEqual([]);
  });

  it("does not run a disabled cron job", async () => {
    const { engine } = setup({ [CRON]: `${BEAT}enabled: false\n` });
    await engine.recover();
    await advance(engine, 2);
    expect(beats(engine)).toBe(0);
  });
});

describe("triggers/*.yaml through the trigger engine", () => {
  const files = {
    "scripts/gate.ts": `${BUN}const e = req.event;\nif (e.drop) console.log("[SILENT]");\nelse if (e.boom) { console.error("bad input"); process.exit(3); }\nelse console.log(JSON.stringify({ payload: { pr: e.pr, tag: "filtered" } }));\n`,
    "triggers/gate.yaml":
      'when: custom.in\nfilter: gate.ts\nthen:\n  uses: event.emit\n  with:\n    event: custom.out\n    payload:\n      pr: "{{ event.pr }}"\n      tag: "{{ event.tag }}"\n',
    "triggers/off.yaml": "when: custom.in\nenabled: false\nthen: { uses: event.emit, with: { event: custom.never } }\n",
  };
  it("runs the filter script: transforms the payload, drops silent events, records failures and skips disabled triggers", async () => {
    const { engine } = setup(files);
    engine.bus.emit("custom.in", { pr: "7" }, { source: "t" });
    engine.bus.emit("custom.in", { pr: "8", drop: true }, { source: "t" });
    await pump(engine);
    expect(engine.store.events.bus(["custom.out"], 0).map((e) => e.payload)).toEqual([{ pr: "7", tag: "filtered" }]);
    expect(engine.store.events.bus(["custom.never"], 0)).toEqual([]);
    expect(engine.store.triggers.list().map((t) => t.id)).toEqual(["gate"]);
    const statuses = engine.store.triggers.pendingRuns();
    expect(statuses).toEqual([]);
    const boom = engine.bus.emit("custom.in", { pr: "9", boom: true }, { source: "t" });
    await pump(engine);
    expect(engine.store.triggers.runOf("gate", boom?.id ?? "")?.status).toBe("fail");
    expect(engine.store.jobs.byDedupe(`trigger:gate:${boom?.id ?? ""}`)?.lastError).toContain("exit 3");
  });
});
