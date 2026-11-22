import { expect, test } from "bun:test";
import { Store } from "./index.js";

test("records step status, attempts and the time a step entered running", () => {
  const store = new Store();
  store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  expect(store.steps.attempts("q", "a")).toBe(0);
  store.steps.set("q", "a", "running");
  store.steps.set("q", "a", "fail", "boom");
  store.steps.set("q", "a", "running");
  store.steps.set("q", "b", "wait");
  expect(store.steps.attempts("q", "a")).toBe(2);
  const rows = store.steps.list("q");
  expect(rows.map((r) => [r.step_id, r.status, r.detail])).toEqual([
    ["a", "running", null],
    ["b", "wait", null],
  ]);
  expect(rows[0]?.entered_at).not.toBeNull();
  expect(rows[1]?.entered_at).toBeNull();
  expect(store.steps.waitingQuestIds()).toEqual(["q"]);
});
