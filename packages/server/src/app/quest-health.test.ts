import { afterEach, expect, test } from "bun:test";
import { healthFindings, questHealth } from "./quest-health.js";
import { setup } from "./test-support.js";

const contexts: ReturnType<typeof setup>[] = [];
afterEach(() => {
  for (const ctx of contexts.splice(0)) ctx.engine.close();
});

test("watchdog records one evidence event and notification per reason and derives stale signals away", async () => {
  const ctx = setup();
  contexts.push(ctx);
  const { engine, rt } = ctx;
  const id = engine.life.createQuest(rt.id, "broken", "simple");
  for (let i = 0; i < 3; i++) engine.life.needsHuman(id, "build: same refusal");
  await engine.recovery.scan();
  await engine.recovery.scan();
  expect(engine.store.questEvents.list(id).filter((e) => e.kind === "doctor.stuck")).toHaveLength(1);
  expect(questHealth(engine.store, engine.store.quests.must(id))?.stuck[0]?.count).toBe(3);
  expect(engine.queries.view(engine.store.quests.must(id)).lane).toBe("needs_you");
  expect(healthFindings(engine.store)).toHaveLength(1);
  const response = await ctx.app.request("/api/health/doctor/quests");
  expect(response.status).toBe(200);
  engine.life.resolveHuman(id);
  expect(questHealth(engine.store, engine.store.quests.must(id))).toBeNull();
  engine.life.complete(id);
  expect(healthFindings(engine.store)).toEqual([]);
});

test("gate reminders do not become stuck signals or a needs-you override", async () => {
  const ctx = setup();
  contexts.push(ctx);
  const id = ctx.engine.life.createQuest(ctx.rt.id, "waiting", "simple");
  ctx.engine.store.steps.set(id, "gate", "wait");
  await ctx.engine.recovery.scan(Date.now() + 25 * 3_600_000);
  expect(questHealth(ctx.engine.store, ctx.engine.store.quests.must(id))).toMatchObject({ stuck: [], reminders: [{ reason: "gate" }] });
  await ctx.engine.recovery.scan(Date.now() + 25 * 3_600_000 + 1000);
  expect(ctx.engine.store.questEvents.list(id).filter((e) => e.kind === "doctor.reminder")).toHaveLength(1);
});

test("idle, cycle and old blocked findings are idempotent across watchdog ticks", async () => {
  for (const state of ["idle", "blocked", "cycle"] as const) {
    const ctx = setup();
    contexts.push(ctx);
    const id = ctx.engine.life.createQuest(ctx.rt.id, state, "simple");
    if (state === "idle") ctx.engine.store.steps.set(id, "build", "running");
    if (state === "blocked") ctx.engine.life.needsHuman(id, "waiting for help");
    if (state === "cycle") {
      for (let index = 0; index < 9; index++)
        ctx.engine.store.transitions.add({
          questId: id,
          stepId: ["a", "b", "c"][index % 3] ?? "a",
          from: "ready",
          to: "running",
          event: "start",
          at: index,
        });
      ctx.engine.store.transitions.add({ questId: id, stepId: "c", from: "running", to: "failed", event: "outcome:revise", at: 10 });
    }
    const now = Date.now() + 3 * 3_600_000;
    await ctx.engine.recovery.scan(now);
    await ctx.engine.recovery.scan(now + 1000);
    expect(ctx.engine.store.questEvents.list(id).filter((e) => e.kind === "doctor.stuck")).toHaveLength(1);
    expect(questHealth(ctx.engine.store, ctx.engine.store.quests.must(id))?.stuck[0]?.reason).toBe(state);
  }
});
