import { expect, test } from "bun:test";
import { Store } from "./index.js";
import type { StorePort } from "./port.js";

test("Store implements StorePort with jobs, subscriptions, triggers and semaphores", () => {
  const store: StorePort = new Store();
  expect(store.jobs.due(0)).toEqual([]);
  expect(store.subscriptions.matching("custom.a")).toEqual([]);
  expect(store.triggers.list()).toEqual([]);
  expect(store.semaphores.held("global", 0)).toBe(0);
  store.close();
});

test("event keys match an exact name and literal case-sensitive prefix", () => {
  const store = new Store();
  for (const key of ["a[?*]:1", "a[?*]:2", "abc:3", "A[?*]:4"]) store.events.add({ name: "custom.a", key, source: "test", payload: {} });
  store.events.add({ name: "custom.b", key: "a[?*]:3", source: "test", payload: {} });
  store.events.add({ name: "custom.a", source: "test", payload: {} });
  expect(store.eventKeys("custom.a", "a[?*]:").sort()).toEqual(["a[?*]:1", "a[?*]:2"]);
  expect(store.eventKeys("custom.a", "")).toHaveLength(4);
  expect(store.eventKeys("custom.a", "missing")).toEqual([]);
  store.close();
});
