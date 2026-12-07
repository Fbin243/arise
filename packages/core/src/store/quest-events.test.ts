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
