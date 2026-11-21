import { expect, test } from "bun:test";
import { JOB_QUEST_STOP } from "../jobs/kinds.js";
import { Store } from "../store/index.js";
import { callKind } from "../store/links.js";
import { stopChildren } from "./children.js";

function rig() {
  const store = new Store();
  for (const id of ["p", "live", "done", "dead"]) store.quests.insert({ id, repoId: null, title: id, prompt: id, pipeline: "x", at: 1 });
  store.quests.patch("done", { completed: 1 });
  store.quests.patch("dead", { terminated: 1 });
  store.links.add("p", "live", callKind("s", "t1"));
  store.links.add("p", "done", callKind("s", "t0"));
  store.links.add("p", "dead", callKind("s", "t2", 1));
  return store;
}

test("stops only the active call children of a step and forgets its call marks", () => {
  const store = rig();
  store.stepState.setMark("p", "s", "call", "t1");
  store.stepState.setMark("p", "s", "map", { results: {} });
  stopChildren(store, "p", "s", 5);
  expect(store.jobs.byDedupe("stop:live")).toMatchObject({ kind: JOB_QUEST_STOP, payload: { questId: "live" } });
  expect(store.jobs.byDedupe("stop:done")).toBeUndefined();
  expect(store.jobs.byDedupe("stop:dead")).toBeUndefined();
  expect(store.stepState.mark("p", "s", "call")).toBeUndefined();
  expect(store.stepState.mark("p", "s", "map")).toBeUndefined();
});

test("leaves children of other steps alone", () => {
  const store = rig();
  stopChildren(store, "p", "other", 5);
  expect(store.jobs.byDedupe("stop:live")).toBeUndefined();
});
