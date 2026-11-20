import { expect, test } from "bun:test";
import { Store } from "./index.js";

const THEN = { uses: "pipeline.start", with: { pipeline: "p" } };

test("indexes triggers by event name and dedupes runs", () => {
  const store = new Store();
  store.triggers.replaceAll([
    {
      id: "vip",
      source: "yaml",
      when: ["custom.a", "custom.b"],
      ifExpr: null,
      filterScript: null,
      dedupeKey: "{{id}}",
      debounceMs: 1000,
      rateLimit: "20/m",
      concurrency: 1,
      then: THEN,
    },
  ]);
  expect(store.triggers.byEvent("custom.a").map((t) => t.id)).toEqual(["vip"]);
  expect(store.triggers.byEvent("custom.z")).toEqual([]);
  expect(store.triggers.beginRun({ triggerId: "vip", eventId: "e1", dedupeKey: "k", at: 1 })).toBe("new");
  expect(store.triggers.beginRun({ triggerId: "vip", eventId: "e2", dedupeKey: "k", at: 2 })).toBe("pending");
  expect(store.triggers.runOf("vip", "k")).toMatchObject({ eventId: "e1", at: 1 });
  expect(store.triggers.beginRun({ triggerId: "vip", eventId: "e2", dedupeKey: "k", at: 2, rearm: true })).toBe("pending");
  expect(store.triggers.runOf("vip", "k")).toMatchObject({ eventId: "e2", at: 1 });
  expect(store.triggers.pendingRuns()).toHaveLength(1);
  store.triggers.finishRun("vip", "e1", "done", 3);
  expect(store.triggers.pendingRuns()).toHaveLength(1);
  store.triggers.finishRun("vip", "e2", "done", 3);
  expect(store.triggers.pendingRuns()).toEqual([]);
  expect(store.triggers.runOf("vip", "k")?.status).toBe("done");
  expect(store.triggers.beginRun({ triggerId: "vip", eventId: "e3", dedupeKey: "k", at: 4 })).toBe("seen");
  expect(store.triggers.beginRun({ triggerId: "vip", eventId: "e3", dedupeKey: "k", at: 4, rearm: true })).toBe("new");
  store.triggers.finishRun("vip", "e3", "fail", 5);
  expect(store.triggers.beginRun({ triggerId: "vip", eventId: "e4", dedupeKey: "k", at: 6 })).toBe("new");
  expect(store.triggers.countSince("vip", 0)).toBe(1);
  store.triggers.replaceAll([]);
  expect(store.triggers.list()).toEqual([]);
});
