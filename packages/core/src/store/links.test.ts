import { expect, test } from "bun:test";
import { Store } from "./index.js";
import { callKind } from "./links.js";

test("links quests and reads parents and children by kind", () => {
  const store = new Store();
  for (const id of ["p", "c1", "c2"]) store.quests.insert({ id, repoId: null, title: id, prompt: id, pipeline: "x", at: 1 });
  store.links.add("p", "c1", "spawn");
  store.links.add("p", "c1", "spawn");
  store.links.add("p", "c2", "call");
  expect(store.links.children("p").sort()).toEqual(["c1", "c2"]);
  expect(store.links.children("p", "call")).toEqual(["c2"]);
  expect(store.links.parents("c1")).toEqual(["p"]);
  expect(store.links.parents("c1", "call")).toEqual([]);
});

test("call links are keyed by step and token so prefixes never collide", () => {
  const store = new Store();
  for (const id of ["p", "a1", "a2", "ab", "other"]) store.quests.insert({ id, repoId: null, title: id, prompt: id, pipeline: "x", at: 1 });
  store.links.add("p", "a1", callKind("a", "t1"));
  store.links.add("p", "a2", callKind("a", "t2", 3));
  store.links.add("p", "ab", callKind("ab", "t1"));
  store.links.add("p", "other", "spawn");
  expect(store.links.callChildren("p", "a").sort()).toEqual(["a1", "a2"]);
  expect(store.links.callChildren("p", "ab")).toEqual(["ab"]);
  expect(store.links.callChildren("p", "missing")).toEqual([]);
  expect(store.links.callChildrenOf("p").sort()).toEqual(["a1", "a2", "ab"]);
  expect(store.links.callParents("a1")).toEqual(["p"]);
  expect(store.links.callParents("other")).toEqual([]);
});
