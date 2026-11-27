import { expect, test } from "bun:test";
import { Store } from "./index.js";

function rig() {
  const store = new Store();
  const repo = store.repos.add("/r", "r");
  store.quests.insert({ id: "q1", repoId: repo, title: "one", prompt: "p", pipeline: "pa", at: 1 });
  store.quests.insert({ id: "q2", repoId: null, title: "two", prompt: "p", pipeline: "pb", at: 1 });
  store.costs.add({ questId: "q1", agent: "w", usd: 1, tokens: 10, model: "m1", step: "s1", sessionId: "x1" });
  store.costs.add({ questId: "q1", agent: "w", usd: 2, tokens: 20, model: "m1", step: "s1", sessionId: "x1" });
  store.costs.add({ questId: "q2", agent: "r", usd: 4, tokens: 40 });
  return { store, repo };
}

test("sums cost per quest, per day and for a set of quests", () => {
  const { store } = rig();
  expect(store.costs.ofQuest("q1")).toBe(3);
  expect(store.costs.since(0)).toBe(7);
  expect(store.costs.since(Date.now() + 10_000)).toBe(0);
  expect(store.costs.sinceFor(["q1", "q2"], 0)).toBe(7);
  expect(store.costs.sinceFor(["q2"], 0)).toBe(4);
  expect(store.costs.sinceFor([], 0)).toBe(0);
});

test("groups cost by agent and lists sessions", () => {
  const { store, repo } = rig();
  expect(store.costs.byAgent("q1")).toEqual([{ agent: "w", usd: 3, tokens: 30, runs: 2 }]);
  expect(store.costs.sessionIds("q1")).toEqual(["x1"]);
  expect(store.costs.list("q1")).toHaveLength(2);
  expect(store.costs.list("q1")).toMatchObject([
    { step: "s1", usd: 1, tokens: 10 },
    { step: "s1", usd: 2, tokens: 20 },
  ]);
  const range = { from: 0, to: Date.now() + 10_000 };
  expect(store.costs.grouped({ ...range, groupBy: "pipeline", repoId: null }).map((r) => [r.key, r.usd])).toEqual([
    ["pb", 4],
    ["pa", 3],
  ]);
  expect(store.costs.grouped({ ...range, groupBy: "model", repoId: repo }).map((r) => r.key)).toEqual(["m1"]);
  expect(store.costs.grouped({ ...range, groupBy: "day", repoId: null })).toHaveLength(1);
  expect(store.costs.sessionRows({ repoId: repo, questId: null })).toMatchObject([{ sessionId: "x1", runs: 2, usd: 3, questTitle: "one" }]);
  expect(store.costs.sessionRows({ repoId: null, questId: "q2" })).toEqual([]);
});

test("groups cost by agent, model and quest label for metrics", () => {
  const { store } = rig();
  store.labels.set("q1", "team", "core");
  store.labels.set("q1", "tier", "gold");
  expect(store.costs.byDimension()).toEqual([
    { agent: "r", model: "unknown", label: "", usd: 4, tokens: 40 },
    { agent: "w", model: "m1", label: "team=core", usd: 3, tokens: 30 },
    { agent: "w", model: "m1", label: "tier=gold", usd: 3, tokens: 30 },
  ]);
});
