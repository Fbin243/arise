import { expect, test } from "bun:test";
import { Store } from "../store/index.js";
import { jobBindings, questBindings } from "./bindings.js";

test("quest and job bindings carry labels and the job attempt", () => {
  const store = new Store();
  store.quests.insert({ id: "q1", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  store.labels.set("q1", "team", "core");
  expect(questBindings(store, "q1")).toEqual({ quest_id: "q1", labels: { team: "core" } });
  expect(questBindings(store, "none")).toEqual({ quest_id: "none" });
  expect(jobBindings(store, { id: "j", attempts: 3, payload: { questId: "q1" } })).toEqual({
    quest_id: "q1",
    labels: { team: "core" },
    job_id: "j",
    attempt: 3,
  });
  expect(jobBindings(store, { id: "j", attempts: 1, payload: {} })).toEqual({ job_id: "j", attempt: 1 });
  store.close();
});
