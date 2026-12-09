import { expect, test } from "bun:test";
import type { QuestRow } from "@arise/core";
import type { DoctorReport } from "./doctor.js";
import { checkIncidents, failedIncidents, healthIncident } from "./monitor-incidents.js";
import { setup } from "./test-support.js";

const report = (at: number, checks: DoctorReport["checks"]): DoctorReport => ({ status: "fail", at, checks });

test("health findings become stuck or waiting incidents keyed by quest and finding", () => {
  const quest = { id: "q1", title: "deploy" } as QuestRow;
  const finding = { reason: "idle" as const, detail: "no activity", step: "build", evidence: ["e1"], count: 1, key: "idle:build" };
  expect(healthIncident({ quest, finding })).toEqual({
    kind: "stuck",
    key: "monitor:q1:idle:build",
    questId: "q1",
    title: "deploy",
    detail: "no activity (step build)\nEvidence:\n- e1",
  });
  expect(healthIncident({ quest, finding: { ...finding, reason: "gate", step: null, evidence: [] } })).toMatchObject({
    kind: "waiting",
    detail: "no activity",
  });
});

test("failing checks and runtime problems are raised once when they start", () => {
  const bad = report(5, [
    { id: "database", label: "Database", status: "fail", detail: "locked" },
    { id: "stuck", label: "Stuck quests", status: "fail", detail: "q1" },
    { id: "runtime", label: "Agent runtime", status: "warn", detail: "down" },
  ]);
  expect(checkIncidents(bad, undefined).map((i) => [i.kind, i.key, i.title])).toEqual([
    ["checks", "monitor:checks:5", "Database"],
    ["runtime", "monitor:runtime:5", "Agent runtime"],
  ]);
  expect(checkIncidents(report(6, bad.checks), bad)).toEqual([]);
  expect(checkIncidents(report(7, [{ id: "database", label: "Database", status: "ok", detail: "" }]), bad)).toEqual([]);
});

test("quests that failed since the last scan become failed incidents", async () => {
  const t = setup();
  const quest = await t.engine.requests.submit({ text: "fix login", source: "test", repo: t.rt.name, pipeline: "simple" });
  if (!quest.ok) throw new Error(quest.error);
  const before = Date.now() - 1000;
  expect(failedIncidents(t.engine.store, before)).toEqual([]);
  t.engine.store.steps.set(quest.id, "build", "fail", "boom");
  t.engine.store.quests.patch(quest.id, { terminated: 1, updated_at: Date.now() });
  expect(failedIncidents(t.engine.store, before)).toEqual([
    { kind: "failed", key: `monitor:failed:${quest.id}`, questId: quest.id, title: "fix login", detail: "build fail: boom" },
  ]);
  expect(failedIncidents(t.engine.store, Date.now() + 60_000)).toEqual([]);
});
