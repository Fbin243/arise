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
