import { expect, test } from "bun:test";
import { type Incident, incidentPrompt, MONITOR_EVENT } from "./chat-monitor.js";
import { setup } from "./test-support.js";

const CONFIG = (monitor: string) =>
  `configVersion: 1\nmodel: test/default\nroutes:\n  - pipeline: simple\nmodules:\n  doctor:\n    monitor:\n${monitor}`;

const incident = (over: Partial<Incident> = {}): Incident => ({
  kind: "checks",
  key: "monitor:checks:1",
  questId: null,
  title: "Database",
  detail: "Database: locked",
  ...over,
});

test("the monitor stays off until enabled", () => {
  const t = setup();
  expect(t.engine.monitor.settings()).toBeNull();
  expect(t.engine.monitor.report(incident())).toEqual({ state: "disabled" });
  expect(t.engine.chats.list()).toEqual([]);
});

test("an incident opens one monitor chat with the autonomy rules and is deduplicated", async () => {
  const t = setup({ replies: { worker: ["looked", "again"] } }, undefined, {
    "config.yaml": CONFIG("      enabled: true\n      agent: worker\n      autonomy: observe\n      triggers: [checks, stuck]\n"),
  });
  const opened = t.engine.monitor.report(incident());
  if (opened.state !== "opened") throw new Error(opened.state);
  await t.engine.chats.idle();
  const chat = t.engine.chats.view(opened.chat);
  expect(chat).toMatchObject({ agent: "worker", origin: "monitor", questId: null, title: "System checks are failing: Database" });
  expect(t.fake.prompts[0]?.prompt).toContain("Autonomy: observe");
  expect(t.engine.store.events.byKey(MONITOR_EVENT, "monitor:checks:1")).toBeDefined();
  expect(t.engine.monitor.report(incident())).toEqual({ state: "duplicate" });
  expect(t.engine.monitor.report(incident({ kind: "failed", key: "k2" }))).toEqual({ state: "ignored" });
});

test("a quest incident continues the open monitor chat of that quest", async () => {
  const t = setup({ replies: { worker: ["one", "two"] } }, undefined, {
    "config.yaml": CONFIG("      enabled: true\n      agent: worker\n"),
  });
  const quest = await t.engine.requests.submit({ text: "fix login", source: "test", repo: t.rt.name, pipeline: "simple" });
  if (!quest.ok) throw new Error(quest.error);
  const first = t.engine.monitor.report(incident({ kind: "stuck", key: "a", questId: quest.id, title: "fix login" }));
  await t.engine.chats.idle();
  const second = t.engine.monitor.report(incident({ kind: "waiting", key: "b", questId: quest.id, title: "fix login" }));
  await t.engine.chats.idle();
  if (first.state !== "opened") throw new Error(first.state);
  expect(second).toEqual({ state: "continued", chat: first.chat });
  expect(t.engine.chats.messages(first.chat).filter((m) => m.role === "user")).toHaveLength(2);
});

test("the daily budget stops new incidents", async () => {
  const t = setup({ replies: { worker: ["costly"] } }, undefined, {
    "config.yaml": CONFIG("      enabled: true\n      agent: worker\n      dailyCostUsd: 0.05\n"),
  });
  t.engine.monitor.report(incident());
  await t.engine.chats.idle();
  expect(t.engine.monitor.report(incident({ key: "next" }))).toEqual({ state: "over_budget" });
});

test("incident prompts describe the quest and the autonomy level", () => {
  const text = incidentPrompt(incident({ kind: "failed", questId: "q1", title: "deploy" }), "full");
  expect(text).toContain("A quest failed: deploy.");
  expect(text).toContain("arise show q1");
  expect(text).toContain("Autonomy: full");
  expect(incidentPrompt(incident(), "safe")).toContain("wait for the user's reply");
});

test("the watchdog scan raises failed quests to the monitor", async () => {
  const t = setup({ replies: { worker: ["on it"] } }, undefined, {
    "config.yaml": CONFIG("      enabled: true\n      agent: worker\n      triggers: [failed]\n"),
  });
  const quest = await t.engine.requests.submit({ text: "fix login", source: "test", repo: t.rt.name, pipeline: "simple" });
  if (!quest.ok) throw new Error(quest.error);
  await t.engine.recovery.scan();
  t.engine.store.steps.set(quest.id, "build", "fail", "boom");
  t.engine.store.quests.patch(quest.id, { terminated: 1, updated_at: Date.now() + 1000 });
  await t.engine.recovery.scan(Date.now() + 2000);
  await t.engine.chats.idle();
  expect(t.engine.chats.list(quest.id).map((c) => [c.origin, c.title])).toEqual([["monitor", "A quest failed: fix login"]]);
});
