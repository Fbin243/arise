import { expect, test } from "bun:test";
import { Store } from "./index.js";

test("inserts quests without a repo or working directory and patches them", () => {
  const store = new Store();
  store.quests.insert({ id: "q1", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 5 });
  expect(store.quests.must("q1")).toMatchObject({ repo_id: null, ref: null, workdir: null, published: 0, stage: "queued", created_at: 5 });
  store.quests.patch("q1", { workdir: "/w", ref: "r", published: 1, updated_at: 9 });
  expect(store.quests.must("q1")).toMatchObject({ workdir: "/w", ref: "r", published: 1, updated_at: 9 });
});

test("lists quests newest first, in insertion order for ids, and fails on unknown ids", () => {
  const store = new Store();
  store.quests.insert({ id: "old", repoId: null, title: "o", prompt: "p", pipeline: "p", at: 1 });
  store.quests.insert({ id: "new", repoId: null, title: "n", prompt: "p", pipeline: "p", at: 2 });
  expect(store.quests.all().map((q) => q.id)).toEqual(["new", "old"]);
  expect(store.quests.ids()).toEqual(["old", "new"]);
  expect(store.quests.get("missing")).toBeUndefined();
  expect(() => store.quests.must("missing")).toThrow("quest not found");
});
