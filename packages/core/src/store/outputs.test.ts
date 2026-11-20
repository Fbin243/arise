import { expect, test } from "bun:test";
import { Store } from "./index.js";

function rig() {
  const store = new Store();
  const questId = "q1";
  store.quests.insert({ id: questId, repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  return { store, questId };
}

test("keeps the latest value of each field across attempts", () => {
  const { store, questId } = rig();
  store.outputs.setAll(questId, "plan", 1, { text: "v1", n: 1 });
  store.outputs.set(questId, "plan", { attempt: 2, field: "text", value: "v2" });
  expect(store.outputs.all(questId)).toEqual({ plan: { text: "v2", n: 1 } });
  expect(store.outputs.field(questId, "plan", "text")).toBe("v2");
  expect(store.outputs.field(questId, "plan", "missing")).toBeUndefined();
});

test("unsets a field in every attempt and stores undefined as null", () => {
  const { store, questId } = rig();
  store.outputs.setAll(questId, "s", 1, { a: 1, b: 2 });
  store.outputs.setAll(questId, "s", 2, { a: 3, c: undefined });
  store.outputs.unset(questId, "s", "a");
  expect(store.outputs.all(questId)).toEqual({ s: { b: 2, c: null } });
});
