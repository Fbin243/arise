import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import type { EngineDeps } from "./deps.js";
import { budgetReason, limitsOf, timeExceeded } from "./limits.js";

test("merges pipeline limit overrides and reports a stop file", () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const d = {
    store,
    config: parseConfig("limits:\n  maxFixLoops: 3\n"),
    pipelines: new Map([
      [
        "p",
        {
          id: "p",
          source: "user",
          path: "",
          enabled: true,
          value: { id: "p", description: "", guardrails: [], deliver: [], steps: [], enabled: true, limits: { maxFixLoops: 9 } },
        },
      ],
    ]),
    stopFileExists: () => true,
  } as unknown as EngineDeps;
  expect(limitsOf(d, questId).maxFixLoops).toBe(9);
  expect(budgetReason(d, questId)).toBe("STOP file present");
});

test("does not count time blocked for a human toward the time limit", () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const d = {
    store,
    config: parseConfig("limits:\n  maxMinutes: 60\n"),
    pipelines: new Map(),
    stopFileExists: () => false,
  } as unknown as EngineDeps;
  const now = Date.now();
  life.setStage(questId, "build");
  store.quests.patch(questId, { started_at: now - 30 * 60_000 });
  life.needsHuman(questId, "review loop limit exceeded");
  store.quests.patch(questId, { wait_since: now - 10 * 60 * 60_000 });
  expect(timeExceeded(d, questId)).toBe(false);
  life.resolveHuman(questId);
  expect(budgetReason(d, questId)).toBeNull();
  expect(timeExceeded(d, questId)).toBe(false);
  store.quests.patch(questId, { started_at: now - 61 * 60_000 });
  expect(budgetReason(d, questId)).toBe("quest time limit reached");
  expect(timeExceeded(d, questId)).toBe(true);
});
