import { expect, spyOn, test } from "bun:test";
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
});

test("finds the latest event within inclusive bounds, scoped to quest and kind", () => {
  const store = new Store();
  const now = spyOn(Date, "now");
  try {
    for (const id of ["q", "other"]) {
      store.quests.insert({ id, repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
    }
    now.mockReturnValue(10);
    store.questEvents.add("q", "request", "first");
    now.mockReturnValue(20);
    store.questEvents.add("q", "request", "second");
    store.questEvents.add("q", "request", "latest at the same timestamp");
    store.questEvents.add("q", "other", "other kind");
    store.questEvents.add("other", "request", "other quest");
    now.mockReturnValue(30);
    store.questEvents.add("q", "request", "later");

    expect(store.questEvents.latestBetween("q", "request", 10, 20)?.detail).toBe("latest at the same timestamp");
    expect(store.questEvents.latestBetween("q", "request", 10, 19)?.detail).toBe("first");
    expect(store.questEvents.latestBetween("q", "request", 21, 29)).toBeUndefined();
  } finally {
    now.mockRestore();
    store.close();
  }
});
