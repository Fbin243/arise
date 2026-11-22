import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { PolicyError } from "../fsm/errors.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import { guardBudget } from "./budget-guard.js";
import type { EngineDeps } from "./deps.js";

test("throws the stop-file reason as a human policy error", () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const d = { store, config: parseConfig(""), pipelines: new Map(), stopFileExists: () => true } as unknown as EngineDeps;
  expect(() => guardBudget(d, questId)).toThrow(PolicyError);
  try {
    guardBudget(d, questId);
  } catch (error) {
    expect(error).toBeInstanceOf(PolicyError);
    expect((error as PolicyError).message).toBe("STOP file present");
    expect((error as PolicyError).needsHuman).toBe(true);
  }
});
