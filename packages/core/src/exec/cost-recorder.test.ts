import { expect, test } from "bun:test";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import { recordAgentCost } from "./cost-recorder.js";
import type { EngineDeps } from "./deps.js";

test("records agent cost against the quest", () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const d = { store, life } as EngineDeps;
  recordAgentCost(d, questId, "build", {
    agent: "worker",
    result: { res: { sessionId: "s", text: "ok", costUsd: 1.5, tokens: 9 }, used: "m" },
  });
  expect(store.costs.ofQuest(questId)).toBe(1.5);
});
