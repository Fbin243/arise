import { expect, test } from "bun:test";
import { parseChatFiles } from "./chats.js";
import { Store } from "./index.js";

test("a chat keeps its messages in order and pages backwards", () => {
  const store = new Store();
  store.chats.create({ id: "c1", agent: "arise", title: "hello" }, 1);
  const first = store.chats.addMessage("c1", { role: "user", text: "hi" }, 2);
  store.chats.addMessage("c1", { role: "agent", text: "hello", costUsd: 0.25, tokens: 10 }, 3);
  store.chats.addMessage("c1", { role: "error", text: "boom" }, 4);
  expect(store.chats.messages("c1").map((m) => m.role)).toEqual(["user", "agent", "error"]);
  expect(store.chats.messages("c1", 1).map((m) => m.text)).toEqual(["boom"]);
  expect(store.chats.messages("c1", 10, first.id + 1).map((m) => m.text)).toEqual(["hi"]);
  expect(store.chats.last("c1")?.text).toBe("boom");
  expect(store.chats.cost("c1")).toBe(0.25);
  expect(store.chats.must("c1").updatedAt).toBe(4);
  store.close();
});

test("chats list newest first and filter by quest", () => {
  const store = new Store();
  store.chats.create({ id: "a", agent: "arise", title: "a" }, 1);
  store.chats.create({ id: "b", agent: "arise", title: "b", questId: "q1", origin: "monitor" }, 2);
  expect(store.chats.list().map((c) => c.id)).toEqual(["b", "a"]);
  expect(store.chats.list({ questId: "q1" }).map((c) => c.origin)).toEqual(["monitor"]);
  expect(store.chats.list({ limit: 1 })).toHaveLength(1);
  store.close();
});

test("a chat binds its agent session and can close, reopen and be removed", () => {
  const store = new Store();
  store.chats.create({ id: "c1", agent: "arise", title: "t" }, 1);
  store.chats.bindSession("c1", "ses_1", "opencode");
  expect(store.chats.must("c1")).toMatchObject({ sessionId: "ses_1", runtime: "opencode", closedAt: null });
  expect(store.chats.open().map((c) => c.id)).toEqual(["c1"]);
  expect(store.chats.close("c1", 5)).toBe(true);
  expect(store.chats.close("c1", 6)).toBe(false);
  expect(store.chats.open()).toEqual([]);
  store.chats.reopen("c1", 7);
  expect(store.chats.must("c1").closedAt).toBeNull();
  expect(store.chats.remove("c1")).toBe(true);
  expect(store.chats.get("c1")).toBeUndefined();
  expect(() => store.chats.must("c1")).toThrow("unknown chat c1");
  store.close();
});

test("chat spend sums messages since a time, optionally by origin", () => {
  const store = new Store();
  store.chats.create({ id: "u", agent: "arise", title: "u" }, 1);
  store.chats.create({ id: "m", agent: "arise", title: "m", origin: "monitor" }, 1);
  store.chats.addMessage("u", { role: "agent", text: "x", costUsd: 1 }, 10);
  store.chats.addMessage("m", { role: "agent", text: "y", costUsd: 2 }, 20);
  store.chats.addMessage("m", { role: "agent", text: "z", costUsd: 4 }, 5);
  expect(store.chats.costSince(10)).toBe(3);
  expect(store.chats.costSince(0, "monitor")).toBe(6);
  store.close();
});

test("a chat is pinned and marked done without changing its activity time", () => {
  const store = new Store();
  store.chats.create({ id: "c1", agent: "arise", title: "t" }, 1);
  expect(store.chats.must("c1")).toMatchObject({ pinnedAt: null, doneAt: null });
  expect(store.chats.mark("c1", { pinned: true, done: true }, 5)).toBe(true);
  expect(store.chats.must("c1")).toMatchObject({ pinnedAt: 5, doneAt: 5, updatedAt: 1 });
  expect(store.chats.mark("c1", { done: false }, 6)).toBe(true);
  expect(store.chats.must("c1")).toMatchObject({ pinnedAt: 5, doneAt: null });
  expect(store.chats.mark("c1", {})).toBe(true);
  expect(store.chats.mark("missing", {})).toBe(false);
  expect(store.chats.mark("missing", { pinned: true })).toBe(false);
  store.close();
});

test("a message keeps its attached files and reads none when absent", () => {
  const store = new Store();
  store.chats.create({ id: "c1", agent: "arise", title: "files" }, 1);
  const files = [{ id: "f1", name: "shot.png", mime: "image/png", size: 42 }];
  expect(store.chats.addMessage("c1", { role: "user", text: "look", files }, 2).files).toEqual(files);
  store.chats.addMessage("c1", { role: "user", text: "plain", files: [] }, 3);
  expect(store.chats.messages("c1").map((m) => m.files)).toEqual([files, []]);
  expect(store.chats.files("c1")).toEqual(files);
  expect(store.chats.files("other")).toEqual([]);
  store.close();
});

test("stored file lists ignore malformed entries", () => {
  expect(parseChatFiles(null)).toEqual([]);
  expect(parseChatFiles("not json")).toEqual([]);
  expect(parseChatFiles('{"id":"x"}')).toEqual([]);
  expect(parseChatFiles('[null,{"id":"a"},{"id":"b","name":"n","mime":"text/plain","size":1}]')).toEqual([
    { id: "b", name: "n", mime: "text/plain", size: 1 },
  ]);
});
