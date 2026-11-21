import type { AriseConfig } from "../config.js";
import { backoffMs, retryPolicy } from "../recovery/policy.js";
import type { Step } from "../registry/schemas/pipeline.js";
import type { Store } from "../store/index.js";
import type { TransitionCtx } from "./types.js";

export interface CtxDeps {
  store: Store;
  config: AriseConfig;
  random: () => number;
}

export function transitionCtx(d: CtxDeps, questId: string, step: Step, now: number = Date.now()): TransitionCtx {
  const policy = retryPolicy(step, d.config);
  const attempts = d.store.stepState.counter(questId, step.id, "retry");
  const { maxQuotaPauses, quotaCooldownMin } = d.config.recovery;
  return {
    stepId: step.id,
    now,
    emit: step.emit,
    rules: { fail: step.on.fail !== undefined, revise: step.on.revise !== undefined, timeout: step.on.timeout !== undefined },
    retry: { attempts, max: policy.max, delayMs: backoffMs(policy, attempts + 1, d.random) },
    quota: { count: d.store.stepState.counter(questId, step.id, "quota"), max: maxQuotaPauses, cooldownMin: quotaCooldownMin },
    resume: { count: d.store.stepState.counter(questId, step.id, "resume") },
  };
}
