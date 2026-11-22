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
