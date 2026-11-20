import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { Store } from "../store/index.js";
import { RunningLedger } from "./running-ledger.js";

function rig(yaml: string) {
  const store = new Store();
  for (const id of ["a", "b", "c"]) store.quests.insert({ id, repoId: null, title: id, prompt: id, pipeline: "p", at: 1 });
  for (const id of ["a", "b"]) store.labels.set(id, "team", "support");
  store.labels.set("c", "team", "sales");
  return { store, limits: parseConfig(yaml).limits };
}

test("blocks a quest when its label already has the maximum running", () => {
  const { store, limits } = rig("limits:\n  byLabel:\n    team:\n      support: { maxConcurrent: 1 }\n");
  const ledger = new RunningLedger();
  expect(ledger.blockedBy(store, limits, "b")).toBeUndefined();
  ledger.add("a");
  expect(ledger.has("a")).toBe(true);
  expect(ledger.blockedBy(store, limits, "b")).toBe("team=support");
  expect(ledger.blockedBy(store, limits, "c")).toBeUndefined();
  ledger.remove("a");
  expect(ledger.blockedBy(store, limits, "b")).toBeUndefined();
});

test("a quest never blocks itself and unlimited labels never block", () => {
  const { store, limits } = rig("limits:\n  byLabel:\n    team:\n      support: { maxConcurrent: 1 }\n");
  const ledger = new RunningLedger();
  ledger.add("a");
  expect(ledger.blockedBy(store, limits, "a")).toBeUndefined();
  expect(ledger.blockedBy(store, parseConfig("").limits, "b")).toBeUndefined();
});

test("tells listeners when a quest leaves", () => {
  const ledger = new RunningLedger();
  let released = 0;
  ledger.onRelease(() => released++);
  ledger.add("a");
  ledger.remove("a");
  expect(released).toBe(1);
});
