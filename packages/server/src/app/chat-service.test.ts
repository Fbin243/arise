import { expect, test } from "bun:test";
import { setup } from "./test-support.js";

test("a chat runs its first message and resumes the same agent session for follow-ups", async () => {
  const t = setup({ replies: { worker: ["hello", "again"] } });
  const chat = t.engine.chats.create({ agent: "worker", text: "hi there" });
  expect(chat).toMatchObject({ title: "hi there", status: "working", origin: "user" });
  expect(chat.activity).toMatchObject({ step: "Starting", finishedAt: null });
  await t.engine.chats.idle();
  expect(chat.activity?.finishedAt).toBeNull();
  t.engine.chats.send(chat.id, "more");
  await t.engine.chats.idle();
  const messages = t.engine.chats.messages(chat.id);
  expect(messages.map((m) => [m.role, m.text])).toEqual([
    ["user", "hi there"],
    ["agent", "hello"],
    ["user", "more"],
    ["agent", "again"],
  ]);
  const view = t.engine.chats.view(chat.id);
  expect(view).toMatchObject({ status: "idle", sessionId: `s-${chat.id}`, preview: "again" });
  expect(view.activity?.finishedAt).toBeNumber();
  expect(view.activity?.startedAt).toBeNumber();
  expect(view.activity?.finishedAt ?? 0).toBeGreaterThanOrEqual(view.activity?.startedAt ?? 0);
  expect(t.engine.chats.list().find((item) => item.id === chat.id)?.activity).toEqual(view.activity);
  expect(view.costUsd).toBeCloseTo(0.2);
  expect(t.fake.prompts.map((p) => p.prompt)).toEqual(["hi there", "more"]);
});

test("a chat defaults to the arise agent and reports an unknown agent as an error message", async () => {
  const t = setup();
  const chat = t.engine.chats.create({ text: "status?" });
  expect(chat.agent).toBe("arise");
  expect(chat.title).toBe("status?");
  await t.engine.chats.idle();
  expect(t.engine.chats.messages(chat.id).at(-1)).toMatchObject({ role: "error", text: "unknown agent arise" });
  expect(t.engine.chats.create({}).title).toBe("Chat with arise");
  expect(t.engine.chats.create({}).activity).toBeNull();
});

test("a failing agent run is kept as an error message", async () => {
  const t = setup({ throwOnAgent: "worker" });
  const chat = t.engine.chats.create({ agent: "worker", text: "go" });
  await t.engine.chats.idle();
  expect(t.engine.chats.messages(chat.id).at(-1)?.role).toBe("error");
  expect(t.engine.chats.view(chat.id).activity?.finishedAt).toBeNumber();
});

test("a quest chat opens with the quest context and lists under that quest", async () => {
  const t = setup();
  const quest = await t.engine.requests.submit({ text: "fix login", source: "test", repo: t.rt.name, pipeline: "simple" });
  if (!quest.ok) throw new Error(quest.error);
  const id = quest.id;
  const chat = t.engine.chats.create({ agent: "worker", text: "why stuck?", questId: id, origin: "monitor" });
  await t.engine.chats.idle();
  const asked = t.fake.prompts.find((p) => p.prompt.includes("why stuck?"));
  expect(asked?.prompt).toContain(`This conversation is about quest ${id} "fix login"`);
  expect(t.engine.chats.list(id).map((c) => c.id)).toEqual([chat.id]);
  expect(t.engine.chats.list("other")).toEqual([]);
  expect(() => t.engine.chats.create({ questId: "missing" })).toThrow("unknown quest missing");
});

test("interrupting and stopping abort the running turn", async () => {
  const t = setup();
  const aborted: string[] = [];
  let release: (text: string) => void = () => undefined;
  let started = 0;
  const running = async (count: number) => {
    while (started < count) await Bun.sleep(1);
  };
  t.fake.agent.runAgent = (a) =>
    new Promise((resolve) => {
      a.onSession?.(`s-${a.questId}`);
      started++;
      release = (text) => resolve({ sessionId: `s-${a.questId}`, text, costUsd: 0, tokens: 0 });
    });
  t.fake.agent.abort = (session) => {
    aborted.push(session);
    release("");
    return Promise.resolve();
  };
  const chat = t.engine.chats.create({ agent: "worker", text: "long job" });
  await running(1);
  expect((await t.engine.chats.interrupt(chat.id)).id).toBe(chat.id);
  await t.engine.chats.idle();
  expect(aborted).toEqual([`s-${chat.id}`]);
  expect(t.engine.chats.messages(chat.id).at(-1)).toMatchObject({ role: "agent", text: "Interrupted." });
  t.engine.chats.send(chat.id, "again");
  await running(2);
  const stopped = await t.engine.chats.stop(chat.id);
  await t.engine.chats.idle();
  expect(stopped.closedAt).not.toBeNull();
  expect(t.engine.chats.view(chat.id).status).toBe("closed");
  expect(aborted).toHaveLength(2);
  t.engine.chats.send(chat.id, "reopen");
  expect(t.engine.chats.view(chat.id).closedAt).toBeNull();
  await running(3);
  release("ok");
  await t.engine.chats.idle();
  expect(await t.engine.chats.remove(chat.id)).toBe(true);
  expect(await t.engine.chats.remove(chat.id)).toBe(false);
});

test("resume replays an unanswered message of an open chat", async () => {
  const t = setup({ replies: { worker: ["back"] } });
  const row = t.engine.store.chats.create({ id: "c1", agent: "worker", title: "t" });
  t.engine.store.chats.addMessage(row.id, { role: "user", text: "still there?" });
  t.engine.store.chats.create({ id: "c2", agent: "worker", title: "done" });
  expect(t.engine.chats.resume()).toBe(1);
  await t.engine.chats.idle();
  expect(t.engine.chats.messages("c1").at(-1)).toMatchObject({ role: "agent", text: "back" });
  expect(() => t.engine.chats.send("c1", "  ")).toThrow("message text is required");
});

test("a chat reports its quest project and keeps pins while a new message brings it back into work", async () => {
  const t = setup({ replies: { worker: ["ok", "again"] } });
  const quest = await t.engine.requests.submit({ text: "fix login", source: "test", repo: t.rt.name, pipeline: "simple" });
  if (!quest.ok) throw new Error(quest.error);
  const chat = t.engine.chats.create({ agent: "worker", text: "hi", questId: quest.id });
  await t.engine.chats.idle();
  expect(chat).toMatchObject({ project: t.rt.name, pinnedAt: null, doneAt: null });
  expect(t.engine.chats.create({ agent: "worker" }).project).toBeNull();
  expect(t.engine.chats.mark(chat.id, { pinned: true, done: true })).toMatchObject({
    pinnedAt: expect.any(Number),
    doneAt: expect.any(Number),
  });
  t.engine.chats.send(chat.id, "more");
  await t.engine.chats.idle();
  expect(t.engine.chats.view(chat.id)).toMatchObject({ pinnedAt: expect.any(Number), doneAt: null });
  expect(t.engine.chats.mark("missing", { pinned: true })).toBeUndefined();
});
