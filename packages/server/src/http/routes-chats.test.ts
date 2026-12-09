import { expect, test } from "bun:test";
import type { TranscriptPort } from "@arise/sdk/ports";
import { setup } from "../app/test-support.js";

const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("the chat routes create, list, read, message and stop a chat", async () => {
  const t = setup({ replies: { worker: ["hello", "more"] } });
  const created = await t.app.request("/api/chats", json({ agent: "worker", text: "hi" }));
  expect(created.status).toBe(201);
  const chat = (await created.json()) as { id: string; status: string };
  expect(chat.status).toBe("working");
  await t.engine.chats.idle();
  const list = (await (await t.app.request("/api/chats")).json()) as { items: { id: string }[] };
  expect(list.items.map((c) => c.id)).toEqual([chat.id]);
  const sent = await t.app.request(`/api/chats/${chat.id}/messages`, json({ text: "again" }));
  expect(sent.status).toBe(200);
  await t.engine.chats.idle();
  const read = (await (await t.app.request(`/api/chats/${chat.id}`)).json()) as { messages: { text: string }[] };
  expect(read.messages.map((m) => m.text)).toEqual(["hi", "hello", "again", "more"]);
  expect((await t.app.request(`/api/chats/${chat.id}/interrupt`, { method: "POST" })).status).toBe(200);
  const stopped = (await (await t.app.request(`/api/chats/${chat.id}/stop`, { method: "POST" })).json()) as { status: string };
  expect(stopped.status).toBe("closed");
  expect((await t.app.request(`/api/chats/${chat.id}`, { method: "DELETE" })).status).toBe(200);
  expect((await t.app.request(`/api/chats/${chat.id}`)).status).toBe(404);
});

test("the chat routes reject unknown chats, quests and empty messages", async () => {
  const t = setup();
  expect((await t.app.request("/api/chats/nope")).status).toBe(404);
  expect((await t.app.request("/api/chats/nope/messages", json({ text: "x" }))).status).toBe(404);
  expect((await t.app.request("/api/chats/nope/interrupt", { method: "POST" })).status).toBe(404);
  expect((await t.app.request("/api/chats/nope/stop", { method: "POST" })).status).toBe(404);
  expect((await t.app.request("/api/chats/nope", { method: "DELETE" })).status).toBe(404);
  expect((await t.app.request("/api/chats/nope/transcript")).status).toBe(404);
  expect((await t.app.request("/api/chats", json({ quest: "missing" }))).status).toBe(400);
  const chat = (await (await t.app.request("/api/chats", json({}))).json()) as { id: string };
  expect((await t.app.request(`/api/chats/${chat.id}/messages`, json({ text: " " }))).status).toBe(400);
  expect((await t.app.request(`/api/chats/${chat.id}/transcript`)).status).toBe(503);
});

test("the chat transcript reads the bound agent session", async () => {
  const seen: { owner: string; known: string[] }[] = [];
  const transcript: TranscriptPort = {
    transcript: (owner, known) => {
      seen.push({ owner, known });
      return Promise.resolve([]);
    },
  };
  const t = setup({ replies: { worker: ["ok"] } }, transcript);
  const chat = t.engine.chats.create({ agent: "worker", text: "hi" });
  await t.engine.chats.idle();
  const res = await t.app.request(`/api/chats/${chat.id}/transcript`);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ sessions: [] });
  expect(seen).toEqual([{ owner: chat.id, known: [`s-${chat.id}`] }]);
  const broken = setup({}, { transcript: () => Promise.reject(new Error("runtime down")) });
  const other = broken.engine.chats.create({ agent: "worker" });
  expect((await broken.app.request(`/api/chats/${other.id}/transcript`)).status).toBe(502);
});
