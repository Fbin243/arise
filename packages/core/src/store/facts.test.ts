import { expect, test } from "bun:test";
import { Store } from "./index.js";

function rig(outputKeys: string[] = []) {
  const store = new Store(":memory:", { outputKeys });
  store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  return store;
}

test("stores business facts, overwrites and removes them", () => {
  const store = rig();
  store.facts.set("q", "ticket", "T-1");
  store.facts.set("q", "ticket", "T-2");
  store.facts.set("q", "nothing", undefined);
  expect(store.facts.get("q", "ticket")).toBe("T-2");
  expect(store.facts.get("q", "nothing")).toBeNull();
  expect(store.facts.get("q", "absent")).toBeUndefined();
  store.facts.remove("q", "ticket");
  expect(Object.keys(store.facts.all("q"))).toEqual(["nothing"]);
});

test("refuses reserved control keys", () => {
  expect(() => rig().facts.set("q", "retry.build", 1)).toThrow("reserved");
  expect(() => rig().facts.set("q", "hint", 1)).toThrow("reserved");
});

test("declared output keys live in step outputs but still read like facts", () => {
  const store = rig(["plan.text"]);
  store.steps.set("q", "plan", "running");
  store.facts.set("q", "plan.text", "the plan");
  expect(store.outputs.field("q", "plan", "text")).toBe("the plan");
  expect(store.facts.get("q", "plan.text")).toBe("the plan");
  expect(store.facts.all("q")).toEqual({ "plan.text": "the plan" });
  store.outputs.set("q", "other", { attempt: 0, field: "x", value: 1 });
  expect(store.facts.get("q", "other.x")).toBe(1);
  expect(store.facts.all("q")["other.x"]).toBeUndefined();
  store.facts.remove("q", "plan.text");
  expect(store.facts.get("q", "plan.text")).toBeUndefined();
});
