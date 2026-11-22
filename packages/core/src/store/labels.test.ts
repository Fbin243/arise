import { expect, test } from "bun:test";
import { Store } from "./index.js";

function rig() {
  const store = new Store();
  for (const id of ["a", "b"]) store.quests.insert({ id, repoId: null, title: id, prompt: id, pipeline: "x", at: 1 });
  return store;
}

test("sets, overwrites and removes labels", () => {
  const store = rig();
  store.labels.set("a", "team", "support");
  store.labels.set("a", "team", "sales");
  store.labels.set("a", "env", "prod");
  expect(store.labels.all("a")).toEqual({ env: "prod", team: "sales" });
  store.labels.remove("a", "env");
  expect(store.labels.all("a")).toEqual({ team: "sales" });
  expect(store.labels.all("b")).toEqual({});
});

test("finds the quests that carry a label value", () => {
  const store = rig();
  store.labels.set("a", "team", "support");
  store.labels.set("b", "team", "sales");
  expect(store.labels.questsWith("team", "support")).toEqual(["a"]);
  expect(store.labels.questsWith("team", "none")).toEqual([]);
});
