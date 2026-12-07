import { expect, test } from "bun:test";
import { Store } from "./index.js";

test("lists quest events in order and finds the owner of an event", () => {
  const store = new Store();
  store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  store.questEvents.add("q", "one", "first");
  store.questEvents.add("q", "two", "second");
  const events = store.questEvents.list("q");
  expect(events.map((e) => e.kind)).toEqual(["one", "two"]);
  expect(store.questEvents.questIdOf(events[0]?.id ?? "")).toBe("q");
  expect(store.questEvents.questIdOf("missing")).toBeUndefined();
  expect(store.questEvents.recent("q", 1).map((e) => e.kind)).toEqual(["two"]);
  expect(store.questEvents.recent("q", 2)).toEqual(events);
  expect(store.questEvents.recent("other", 2)).toEqual([]);
});

test("pages conversation events with stable cursors even when timestamps tie and finds pending turns", () => {
  const store = new Store();
  store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  for (let n = 0; n < 70; n++) store.questEvents.add("q", "chat.user", JSON.stringify({ request: String(n), step: "s", text: "hi" }));
  store.questEvents.add("q", "chat.user", JSON.stringify({ request: "other", step: "other", text: "hi" }));
  store.questEvents.add("q", "cost", "not json");
  const page = store.questEvents.conversation("q", "s");
  expect(page).toHaveLength(51);
  const older = store.questEvents.conversation("q", "s", page[0]?.cursor);
  expect(older).toHaveLength(19);
  const next = store.questEvents.nextConversation("q");
  expect(next?.request).toBe("0");
  expect(store.questEvents.conversationResult("q", "0")).toBe(false);
  store.questEvents.add("q", "chat.reply", JSON.stringify({ request: "0", step: "s", text: "reply" }));
  expect(store.questEvents.conversationResult("q", "0")).toBe(true);
  expect(store.questEvents.nextConversation("q", next?.cursor)?.request).toBe("1");
  expect(store.questEvents.nextConversation("missing")).toBeUndefined();
  store.close();
});
