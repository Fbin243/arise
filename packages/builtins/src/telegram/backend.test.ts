import { expect, it } from "bun:test";
import { createApiClient } from "@arise/client";
import { createChatBackend } from "./backend.js";

it("sends Telegram quest controls to current routes", async () => {
  const calls: { path: string; body: unknown }[] = [];
  const backend = createChatBackend(
    createApiClient("http://daemon.test", async (input, init) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const path = new URL(request.url).pathname;
      if (request.method === "GET") return Response.json([{ id: "1234-full" }]);
      calls.push({ path, body: await request.json() });
      return Response.json({ ok: true });
    }),
  );
  await backend.act("approve", "1234");
  await backend.act("reject", "1234");
  await backend.act("stop", "1234");
  await backend.act("retry", "1234");
  await backend.say("answer", "1234", "yes");
  await backend.say("feedback", "1234", "revise");
  await backend.say("steer", "1234", "guidance");
  expect(calls).toEqual([
    { path: "/api/quests/1234-full/decide", body: { choice: "approve" } },
    { path: "/api/quests/1234-full/stop", body: { reason: "rejected by human" } },
    { path: "/api/quests/1234-full/stop", body: {} },
    { path: "/api/quests/1234-full/restart", body: {} },
    { path: "/api/quests/1234-full/decide", body: { choice: "answer", note: "yes" } },
    { path: "/api/quests/1234-full/message", body: { text: "revise" } },
    { path: "/api/quests/1234-full/message", body: { text: "guidance" } },
  ]);
});

it("submits a quest as a routed request with the chat origin and a redelivery key", async () => {
  const calls: { path: string; body: unknown }[] = [];
  const backend = createChatBackend(
    createApiClient("http://daemon.test", async (input, init) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      calls.push({ path: new URL(request.url).pathname, body: await request.json() });
      return Response.json({ id: "1234-full", pipeline: "p", route: { by: "static", rule: "0" } }, { status: 201 });
    }),
  );
  expect(
    await backend.quest("ship it", { repo: "proj", facts: { "plan.mode": "direct" }, actor: "telegram:7", key: "telegram:7:42" }),
  ).toBe("quest 1234-ful accepted");
  expect(calls).toEqual([
    {
      path: "/api/requests",
      body: {
        text: "ship it",
        source: "telegram",
        channel: "telegram",
        repo: "proj",
        facts: { "plan.mode": "direct" },
        actor: "telegram:7",
        key: "telegram:7:42",
      },
    },
  ]);
});

it("reports a rejected request with the pipelines the daemon suggests", async () => {
  const backend = createChatBackend(
    createApiClient("http://daemon.test", () =>
      Promise.resolve(
        Response.json({ error: "no matching route; pipelines: a, b", suggestions: ["a", "b"], problems: [] }, { status: 422 }),
      ),
    ),
  );
  await expect(backend.quest("x", {})).rejects.toThrow("no matching route; pipelines: a, b");
});
