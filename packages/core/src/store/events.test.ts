import { expect, test } from "bun:test";
import { Store } from "./index.js";

test("dedupes keyed events, refreshing their time, and filters by name and age", () => {
  const store = new Store();
  const a = store.events.add({ name: "custom.a", payload: { n: 1 }, key: "k", source: "t" });
  expect(a).toMatchObject({ name: "custom.a", key: "k", payload: { n: 1 } });
  expect(store.events.add({ name: "custom.a", payload: {}, key: "k", source: "t" })).toBeUndefined();
  store.events.add({ name: "custom.b", payload: {}, source: "t" });
  expect(store.events.bus(["custom.a"], 0)).toHaveLength(1);
  expect(store.events.bus([], 0)).toEqual([]);
  expect(store.events.bus(["custom.a", "custom.b"], Date.now() + 10_000)).toEqual([]);
  expect(store.events.recent(1)).toHaveLength(1);
  store.events.remove("custom.a", "k");
  expect(store.events.bus(["custom.a"], 0)).toEqual([]);
});

test("outbox lists unpublished events after a cursor and marks them published", () => {
  const store = new Store();
  const first = store.events.add({ name: "custom.a", payload: { n: 1 }, source: "t" });
  store.events.add({ name: "custom.a", payload: { n: 2 }, source: "t" });
  expect(store.events.unpublished()).toHaveLength(2);
  const cursor = store.events.maxRowid() - 1;
  expect(store.events.after("custom.a", cursor)).toHaveLength(1);
  store.events.markPublished(first?.id ?? "", 9);
  expect(store.events.unpublished()).toHaveLength(1);
  expect(store.events.get(first?.id ?? "")?.name).toBe("custom.a");
});

test("adds an event under a caller supplied id and finds it by name and key", () => {
  const store = new Store();
  const added = store.events.add({ id: "fixed", name: "custom.a", payload: { n: 1 }, key: "k", source: "t" });
  expect(added?.id).toBe("fixed");
  expect(store.events.byKey("custom.a", "k")?.id).toBe("fixed");
  expect(store.events.byKey("custom.a", "other")).toBeUndefined();
});
