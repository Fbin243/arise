import { describe, expect, it } from "bun:test";
import { parseConfig } from "../config.js";
import type { Step } from "../registry/schemas/pipeline.js";
import { StepSchema } from "../registry/schemas/pipeline.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import { transitionCtx } from "./context.js";

function step(over: Record<string, unknown> = {}): Step {
  return StepSchema.parse({ id: "build", uses: "script", ...over });
}

function quest(store: Store): string {
  return new Lifecycle(store).createQuest(store.repos.add("/repo", "repo"), "do it", "p");
}

describe("transitionCtx", () => {
  it("reads counters, policy and loop rules for the step", () => {
    const store = new Store();
    const q = quest(store);
    const config = parseConfig("recovery:\n  retry: { max: 4, backoffSec: [10] }\n  quotaCooldownMin: 7\n  maxQuotaPauses: 3\n");
    store.stepState.setCounter(q, "build", "retry", 2);
    store.stepState.setCounter(q, "build", "quota", 1);
    store.stepState.setCounter(q, "build", "resume", 5);
    const ctx = transitionCtx({ store, config, random: () => 0.5 }, q, step({ emit: "built", on: { revise: { goto: "build" } } }), 42);
    expect(ctx).toEqual({
      stepId: "build",
      now: 42,
      emit: "built",
      rules: { fail: false, revise: true, timeout: false },
      retry: { attempts: 2, max: 4, delayMs: 10_000 },
      quota: { count: 1, max: 3, cooldownMin: 7 },
      resume: { count: 5 },
    });
  });

  it("prefers the retry policy of the step", () => {
    const store = new Store();
    const ctx = transitionCtx(
      { store, config: parseConfig(""), random: () => 0.5 },
      quest(store),
      step({ retry: { max: 1, backoff: "2s" }, on: { revise: { goto: "build" } } }),
    );
    expect(ctx.retry).toMatchObject({ attempts: 0, max: 1, delayMs: 2000 });
    expect(ctx.rules.revise).toBe(true);
  });
});
