import { afterEach, describe, expect, test } from "bun:test";
import type { RuntimeForm, RuntimeFormsPort } from "@arise/sdk/ports";
import { setup } from "../app/test-support.js";
import { questViewRoutes } from "./routes-quest-views.js";

const contexts: ReturnType<typeof setup>[] = [];
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.engine.close();
});

function fixture(status?: number) {
  const ctx = setup();
  contexts.push(ctx);
  const id = ctx.engine.life.createQuest(ctx.rt.id, "work", "simple");
  const calls: unknown[] = [];
  const forms: RuntimeFormsPort = {
    async list(questId, sessionId) {
      calls.push({ questId, sessionId });
      return [];
    },
    async reply(input) {
      calls.push(input);
      if (status) throw Object.assign(new Error("private runtime detail"), { status });
    },
  };
  return { id, calls, app: questViewRoutes({ engine: ctx.engine, forms }), ctx };
}

test("pending forms change quest list and detail until the last answer, without stopping the step", async () => {
  const form = { id: "first", sessionID: "s", title: "Choose a colour", fields: [{ key: "colour", title: "Colour", type: "string" }] };
  let pending: RuntimeForm[] = [];
  const ctx = setup(
    {},
    undefined,
    {},
    {
      pendingForms: (id) => (id === questId ? pending : []),
      forms: {
        list: async () => pending,
        reply: async ({ formId }) => {
          pending = pending.filter((item) => item.id !== formId);
        },
      },
    },
  );
  contexts.push(ctx);
  const questId = ctx.engine.life.createQuest(ctx.rt.id, "Paint a sample", "simple");
  ctx.engine.store.quests.patch(questId, { activity: "active", stage: "build", session_id: "s" });
  ctx.engine.store.stepState.setState(questId, "build", "running");
  ctx.engine.store.steps.set(questId, "build", "running");
  const path = `/api/quests/${questId}`;
  const read = async () => (await ctx.app.request(path)).json();
  const reply = (id: string) =>
    ctx.app.request(`${path}/sessions/s/forms/${id}/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ answer: { colour: "green" } }),
    });
  expect(await read()).toMatchObject({ status: "working", lane: "working", activity: "active" });
  pending = [form, { ...form, id: "second" }];
  const waiting = {
    status: "awaiting_answers",
    lane: "waiting",
    activity: "waiting_input",
    waitingOnRuntime: true,
    needsHumanReason: "A runtime question needs your answer.",
  };
  const detail = await ctx.app.request(path);
  expect(await detail.json()).toMatchObject({
    ...waiting,
    runtimeForms: pending,
    steps: [{ id: "build", status: "running" }, { id: "gate" }, { id: "done" }],
  });
  expect(detail.headers.get("cache-control")).toBe("no-store");
  expect(await (await ctx.app.request("/api/quests")).json()).toMatchObject([waiting]);
  expect(await (await ctx.app.request("/api/quest-summaries")).json()).toMatchObject({ items: [waiting] });
  expect((await reply("first")).status).toBe(200);
  expect(await read()).toMatchObject({ ...waiting, runtimeForms: [{ id: "second" }] });
  expect((await reply("second")).status).toBe(200);
  expect(await read()).toMatchObject({ status: "working", lane: "working", activity: "active", needsHumanReason: null });
  expect(ctx.engine.store.quests.must(questId).needs_human).toBe(0);
  expect(ctx.engine.store.stepState.state(questId, "build")).toBe("running");
  pending = [{ ...form, fields: [{ key: "other", title: "Other", type: "unsupported" }] }];
  expect(await read()).toMatchObject({ status: "working" });
  pending = [form];
  ctx.engine.store.quests.patch(questId, { activity: "exited", terminated: 1 });
  expect(await read()).toMatchObject({ status: "terminated", lane: "terminated", activity: "exited" });
  expect(await read()).not.toHaveProperty("runtimeForms");
});

test("form changes are scoped to their quest without persisting the event", () => {
  const f = fixture();
  const frames: unknown[] = [];
  const off = f.ctx.cdc.subscribe((changes) => frames.push(changes));
  const before = f.ctx.engine.store.changes.latest();
  f.ctx.cdc.publishRuntimeForms(f.id);
  off();
  f.ctx.cdc.publishRuntimeForms("other");
  expect(frames).toMatchObject([[{ entity: "runtime_forms", entity_id: f.id, questId: f.id, op: "update" }]]);
  expect(f.ctx.engine.store.changes.latest()).toBe(before);
});

describe("runtime question routes", () => {
  test("lists forms without caching private questions", async () => {
    const f = fixture();
    const response = await f.app.request(`/quests/${f.id}/sessions/s/forms`);
    expect(await response.json()).toEqual({ forms: [] });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(f.calls).toEqual([{ questId: f.id, sessionId: "s" }]);
  });

  test("sends structured answers only to the selected form", async () => {
    const f = fixture();
    const response = await f.app.request(`/quests/${f.id}/sessions/s/forms/f/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ answer: { q0: "custom reply" } }),
    });
    expect(response.status).toBe(200);
    expect(f.calls).toEqual([{ questId: f.id, sessionId: "s", formId: "f", answer: { q0: "custom reply" } }]);
  });

  test("preserves settled status without leaking runtime details", async () => {
    const f = fixture(409);
    const response = await f.app.request(`/quests/${f.id}/sessions/s/forms/f/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ answer: {} }),
    });
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain("private runtime detail");
  });

  test("rejects unknown quests and unavailable ports", async () => {
    const f = fixture();
    expect((await f.app.request("/quests/missing/sessions/s/forms")).status).toBe(404);
    const app = questViewRoutes({ engine: f.ctx.engine });
    expect((await app.request(`/quests/${f.id}/sessions/s/forms`)).status).toBe(503);
    expect(
      (
        await app.request(`/quests/${f.id}/sessions/s/forms/f/reply`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ answer: {} }),
        })
      ).status,
    ).toBe(503);
  });
});
