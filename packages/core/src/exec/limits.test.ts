import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import type { EngineDeps } from "./deps.js";
import { budgetReason, limitsOf } from "./limits.js";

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
