import { expect, test } from "bun:test";
import { Store } from "./index.js";

test("reports row changes since a sequence number", () => {
  const store = new Store();
  expect(store.changes.latest()).toBe(0);
  store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  const all = store.changes.since(0);
  expect(all[0]).toMatchObject({ entity: "quests", entity_id: "q", op: "insert" });
  expect(store.changes.latest()).toBe(all.at(-1)?.seq ?? -1);
  expect(store.changes.since(store.changes.latest())).toEqual([]);
  expect(store.changes.since(0, 1)).toHaveLength(1);
});
