import { afterEach, describe, expect, test } from "bun:test";
import type { RuntimeFormsPort } from "@arise/sdk/ports";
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
