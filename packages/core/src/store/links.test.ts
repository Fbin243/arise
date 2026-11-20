import { expect, test } from "bun:test";
import { Store } from "./index.js";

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
