import { expect, test } from "bun:test";
import { Store } from "./index.js";

function seed(store: Store): string {
  const id = store.id();
  store.quests.insert({ id, repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  return id;
}

test("registers waiting steps, looks up by event name and advances the cursor", () => {
  const store = new Store();
  const questId = seed(store);
  store.subscriptions.add({
    questId,
    stepId: "w",
    eventName: "custom.a",
    correlationKey: "k1",
    matchExpr: { id: "A" },
    cursor: 3,
  });
  store.subscriptions.add({ questId, stepId: "w", eventName: "custom.b", cursor: 0 });
  expect(store.subscriptions.matching("custom.a", "k1")).toHaveLength(1);
  expect(store.subscriptions.matching("custom.a", "other")).toEqual([]);
  store.subscriptions.add({ questId, stepId: "x", eventName: "custom.ci", cursor: 0 });
  expect(store.subscriptions.matching("custom.ci", "f1").map((s) => s.stepId)).toEqual(["x"]);
  expect(store.subscriptions.matching("custom.b").map((s) => s.stepId)).toEqual(["w"]);
  const [sub] = store.subscriptions.list(questId, "w");
  expect(sub?.cursor).toBe(3);
  store.subscriptions.setCursor(sub?.id ?? "", 9);
  expect(store.subscriptions.list(questId, "w")[0]?.cursor).toBe(9);
  store.subscriptions.dropStep(questId, "w");
  expect(store.subscriptions.list(questId, "w")).toEqual([]);
  store.subscriptions.dropQuest(questId);
  expect(store.subscriptions.list(questId)).toEqual([]);
});

test("replacing a subscription for the same step keeps a single row", () => {
  const store = new Store();
  const questId = seed(store);
  store.subscriptions.add({ questId, stepId: "w", eventName: "custom.a", cursor: 1 });
  store.subscriptions.add({ questId, stepId: "w", eventName: "custom.a", cursor: 4, matchExpr: { n: 1 } });
  const rows = store.subscriptions.list(questId, "w");
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ cursor: 4, matchExpr: { n: 1 } });
  store.subscriptions.dropQuest(questId);
  expect(store.subscriptions.matching("custom.a")).toEqual([]);
});
