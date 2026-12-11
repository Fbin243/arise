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

interface Page {
  messages: { id: number; text: string }[];
}

test("the chat read pages messages backwards by limit and before cursor", async () => {
  const t = setup();
  const chat = t.engine.chats.create({ agent: "worker" });
  for (const text of ["a", "b", "c", "d", "e"]) t.engine.store.chats.addMessage(chat.id, { role: "user", text });
  const read = async (query: string) => (await (await t.app.request(`/api/chats/${chat.id}?${query}`)).json()) as Page;
  const latest = await read("limit=2");
  expect(latest.messages.map((m) => m.text)).toEqual(["d", "e"]);
  const older = await read(`limit=2&before=${latest.messages[0]?.id}`);
  expect(older.messages.map((m) => m.text)).toEqual(["b", "c"]);
  const start = await read(`limit=2&before=${older.messages[0]?.id}`);
  expect(start.messages.map((m) => m.text)).toEqual(["a"]);
  expect((await read("")).messages).toHaveLength(5);
  expect((await t.app.request(`/api/chats/${chat.id}?limit=0`)).status).toBe(400);
  expect((await t.app.request(`/api/chats/${chat.id}?limit=101`)).status).toBe(400);
});

test("the chat routes reject unknown chats, quests and empty messages", async () => {
  const t = setup();
  expect((await t.app.request("/api/chats/nope")).status).toBe(404);
  expect((await t.app.request("/api/chats/nope/messages", json({ text: "x" }))).status).toBe(404);
  expect((await t.app.request("/api/chats/nope/interrupt", { method: "POST" })).status).toBe(404);
  expect((await t.app.request("/api/chats/nope/stop", { method: "POST" })).status).toBe(404);
  expect((await t.app.request("/api/chats/nope", { method: "DELETE" })).status).toBe(404);
  expect((await t.app.request("/api/chats/nope/transcript")).status).toBe(404);
  expect((await t.app.request("/api/chats/nope", { ...json({ pinned: true }), method: "PATCH" })).status).toBe(404);
  expect((await t.app.request("/api/chats", json({ quest: "missing" }))).status).toBe(400);
  const chat = (await (await t.app.request("/api/chats", json({}))).json()) as { id: string };
  expect((await t.app.request(`/api/chats/${chat.id}/messages`, json({ text: " " }))).status).toBe(400);
  expect((await t.app.request(`/api/chats/${chat.id}/transcript`)).status).toBe(503);
  expect((await t.app.request(`/api/chats/${chat.id}`, { ...json({ pinned: "yes" }), method: "PATCH" })).status).toBe(400);
});

test("the chat routes pin a chat and mark it done", async () => {
  const t = setup();
  const chat = (await (await t.app.request("/api/chats", json({}))).json()) as { id: string };
  const marked = await t.app.request(`/api/chats/${chat.id}`, { ...json({ pinned: true, done: true }), method: "PATCH" });
  expect(marked.status).toBe(200);
  expect(await marked.json()).toMatchObject({ id: chat.id, pinnedAt: expect.any(Number), doneAt: expect.any(Number) });
  const cleared = await t.app.request(`/api/chats/${chat.id}`, { ...json({ pinned: false }), method: "PATCH" });
  expect(await cleared.json()).toMatchObject({ pinnedAt: null, doneAt: expect.any(Number) });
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
