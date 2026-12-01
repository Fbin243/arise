import { expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { Hono } from "hono";
import { OpenCode } from "@opencode/client";
import { createRuntimeForms } from "../packages/adapters/src/runtime-opencode/forms.js";
import { setup } from "../packages/server/src/app/test-support.js";
import { questViewRoutes } from "../packages/server/src/http/routes-quest-views.js";
import { ApiAuth, apiAccess } from "../packages/server/src/http/auth.js";
import { nativeApi, nativeMcp } from "./fixtures/agent-native-semantics.js";
import { workflowObject } from "./fixtures/agent-workflow.js";

test("native authorized child-session forms preserve nested falsy/empty answers and bound UTF-8 before approval", async () => {
  const context = setup();
  const id = context.engine.life.createQuest(context.rt.id, "form fixture", "simple");
  const other = context.engine.life.createQuest(context.rt.id, "other fixture", "simple");
  context.engine.store.agentSessions.bind("child/session", "fixture-runtime", id);
  const answers: unknown[] = [];
  const runtime = new Hono()
    .use("*", async (c, next) => {
      if (c.req.header("authorization") !== "Bearer synthetic-runtime") return c.json({ error: "unauthorized" }, 401);
      return next();
    })
    .get("/api/session/:session", (c) => c.json({ data: { id: c.req.param("session"), metadata: { questId: id } } }))
    .get("/api/session/:session/form", (c) =>
      c.json({ data: [{ id: "form/one", sessionID: c.req.param("session"), title: "Fixture", fields: [] }] }),
    )
    .post("/api/session/:session/form/:form/reply", async (c) => {
      answers.push({ session: c.req.param("session"), form: c.req.param("form"), ...workflowObject(await c.req.json()) });
      return c.body(null, 204);
    });
  const request: typeof fetch = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      Promise.resolve(runtime.request(input instanceof Request ? new Request(input, init) : new Request(String(input), init))),
    { preconnect: fetch.preconnect },
  );
  const endpoint = { url: "http://127.0.0.1:7779", headers: { authorization: "Bearer synthetic-runtime" }, request };
  const sdk = OpenCode.make({ baseUrl: endpoint.url, headers: endpoint.headers, fetch: request });
  const forms = createRuntimeForms({ endpoint, sessions: sdk.session });
  const app = new Hono()
    .use("/api/*", apiAccess({ auth: new ApiAuth("test-api-token"), allowedOrigins: [] }))
    .route("/api", questViewRoutes({ engine: context.engine, forms }));
  const mcp = await nativeMcp(nativeApi(app));
  try {
    expect(await mcp.data("arise_runtime_forms_list", { id, session: "child/session" })).toMatchObject({
      forms: [{ id: "form/one", sessionID: "child/session" }],
    });
    for (const answer of [{}, { nested: { values: [false, 0, "", null, {}, []], unicode: "雪" } }, { large: "é".repeat(120_000) }]) {
      const input = { id, session: "child/session", form: "form/one", answer };
      expect(await mcp.write("arise_runtime_form_reply", "runtime_form_reply", input)).toMatchObject({ ok: true });
      expect(answers.at(-1)).toEqual({ session: "child/session", form: "form/one", answer });
    }
    const approved = mcp.approved.length;
    for (const answer of [null, false, []]) {
      expect(
        (
          await mcp.client.callTool({
            name: "arise_runtime_form_reply",
            arguments: { id, session: "child/session", form: "form/one", answer },
          })
        ).isError,
      ).toBe(true);
    }
    expect(
      (
        await mcp.client.callTool({
          name: "arise_runtime_form_reply",
          arguments: { id, session: "child/session", form: "form/one", answer: { large: "é".repeat(132_000) } },
        })
      ).structuredContent,
    ).toMatchObject({ error: { httpStatus: 400 } });
    expect(mcp.approved).toHaveLength(approved);
    const wrong = { id: other, session: "child/session", form: "form/one", answer: { false: false } };
    mcp.allow("runtime_form_reply", wrong);
    expect((await mcp.client.callTool({ name: "arise_runtime_form_reply", arguments: wrong })).structuredContent).toMatchObject({
      error: { httpStatus: 404 },
    });
    expect(answers).toHaveLength(3);
    expect((await app.request(`/api/quests/${id}/sessions/child/forms`)).status).toBe(401);
  } finally {
    await mcp.close();
    context.engine.close();
    await rm(context.dir, { recursive: true, force: true });
  }
}, 30000);
