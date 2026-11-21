import { expect, test } from "bun:test";
import { caps } from "@arise/sdk/plugin";
import { parseConfig } from "../config.js";
import { ActionRegistry } from "../actions/registry.js";
import { ConfigError } from "../fsm/errors.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import type { EngineDeps } from "./deps.js";
import { stepContext } from "./step-context.js";
import { StepRuns } from "./step-runs.js";
import { StepSchema } from "../registry/schemas/pipeline.js";

test("refuses capabilities that the action did not declare", () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const d = { store, life, config: parseConfig(""), env: () => undefined } as unknown as EngineDeps;
  const entry = new ActionRegistry().must("facts.set");
  const ctx = stepContext(
    {
      d,
      questId,
      step: StepSchema.parse({ id: "a", uses: "facts.set", with: { values: { k: 1 } } }),
      input: undefined,
      entering: true,
      run: new StepRuns().begin(questId, "a"),
      source: "quest:q",
    },
    entry,
  );
  expect(ctx.with).toEqual({ values: { k: 1 } });
  expect(() => ctx.use(caps.agents)).toThrow(ConfigError);
});
