import { expect, test } from "bun:test";
import { leave } from "../engine/holds.js";
import { Store } from "../store/index.js";
import { parseRateLimit, triggerAcquire, triggerRateOk } from "./gate.js";

const ROW = {
  id: "vip",
  source: "yaml",
  when: ["custom.a"],
  ifExpr: null,
  filterScript: null,
  dedupeKey: null,
  debounceMs: null,
  rateLimit: "2/m",
  concurrency: 1,
  then: { uses: "event.emit" },
};

test("parses rate limits and gates concurrency", () => {
  expect(parseRateLimit("10/m")).toEqual({ n: 10, windowMs: 60_000 });
  expect(parseRateLimit(null)).toBeUndefined();
  const store = new Store();
  store.triggers.replaceAll([ROW]);
  expect(triggerRateOk(store, ROW, 1000)).toBe(true);
  store.triggers.beginRun({ triggerId: "vip", eventId: "e1", dedupeKey: "a", at: 900 });
  store.triggers.beginRun({ triggerId: "vip", eventId: "e2", dedupeKey: "b", at: 950 });
  expect(triggerRateOk(store, ROW, 1000)).toBe(false);
  const first = triggerAcquire(store, ROW, "h1", 1000);
  expect(first).toBeDefined();
  expect(triggerAcquire(store, ROW, "h2", 1000)).toBeUndefined();
  leave(store, first ?? { tokens: [] });
  expect(triggerAcquire(store, ROW, "h2", 1000)).toBeDefined();
  expect(triggerAcquire(store, { ...ROW, concurrency: null }, "h3", 1000)).toEqual({ tokens: [] });
});
