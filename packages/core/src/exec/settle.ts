import type { StepInput } from "@arise/sdk/plugin";
import { transitionCtx } from "../fsm/context.js";
import { stepError } from "../fsm/errors.js";
import type { Applied } from "../fsm/apply.js";
import type { DeferredEffect, StepEvent, StepResult, Verdict } from "../fsm/types.js";
import { questBindings } from "../telemetry/bindings.js";
import { METRICS } from "../telemetry/metrics.js";
import { isManualPause } from "../recovery/policy.js";
import type { PipelineDef, Step } from "../registry/schemas/pipeline.js";
import type { EngineDeps } from "./deps.js";
import { dependentsOf } from "./graph.js";
import { block, bumpLoop, notify } from "./human.js";
import { limitsOf } from "./limits.js";
import { renderTemplate } from "./quest-vars.js";
import { holdsFor } from "./step-expr.js";
import { bindWait, startWaitWatch } from "./wait-binding.js";

export type Inputs = Map<string, StepInput>;

export interface Settling {
  d: EngineDeps;
  questId: string;
  def: PipelineDef;
  step: Step;
  inputs: Inputs;
}

function eventOf(d: EngineDeps, questId: string, result: StepResult): StepEvent {
  switch (result.kind) {
    case "success":
    case "fail":
    case "revise":
    case "wait":
    case "halt":
      return { type: "outcome", kind: result.kind, detail: result.detail, ...(result.needsHuman === true ? { needsHuman: true } : {}) };
    case "timeout":
      if (isManualPause(d.store.stepState.pause(questId))) return { type: "suspend", detail: "paused by hand" };
      return { type: "timeout", detail: result.detail };
    case "retry":
      return { type: "failure", error: stepError(result.contended === undefined ? "transient" : "contended", result.detail) };
    case "pause":
      return { type: "failure", error: stepError("quota", result.detail) };
    case "error":
      return { type: "failure", error: result.error };
  }
}

type RouteEffect = Extract<DeferredEffect, { type: "route" }>;

async function route(s: Settling, effect: RouteEffect): Promise<boolean> {
  const { d, questId, def, step, inputs } = s;
  const rule = step.on[effect.outcome];
  if (rule === undefined) return false;
  const own = rule.maxLoops !== undefined;
  const ok = await bumpLoop(d, questId, {
    max: rule.maxLoops ?? limitsOf(d, questId).maxFixLoops,
    exhausted: rule.exhausted ?? `${step.id} loop limit exceeded`,
    ...(own ? { scope: { step: step.id, outcome: effect.outcome } } : {}),
  });
  if (!ok) return false;
  const prompt = await renderTemplate(d, questId, rule.prompt, { detail: effect.detail });
  if (d.store.quests.must(questId).terminated) return false;
  for (const sid of dependentsOf(def, rule.goto)) d.life.machine.step(questId, sid, { type: "reset", cause: "loop" });
  inputs.set(rule.goto, rule.checkpoint === undefined ? { prompt } : { prompt, checkpoint: rule.checkpoint });
  return true;
}

async function drain(s: Settling, applied: Applied): Promise<boolean> {
  const { d, questId, step } = s;
  let go = applied.to === "succeeded";
  for (const effect of applied.deferred) {
    switch (effect.type) {
      case "dropPoll":
        d.watches.drop(questId, step.id);
        d.store.subscriptions.dropStep(questId, step.id);
        break;
      case "notify":
        await notify(d, questId, { kind: "info", text: effect.text, ...(effect.actions === undefined ? {} : { actions: effect.actions }) });
        break;
      case "block":
        await block(d, questId, effect.reason);
        break;
      case "route":
        go = await route(s, effect);
        break;
    }
  }
  return go;
}

function countRetry(s: Settling, event: StepEvent, applied: Applied): void {
  const { d, questId, step } = s;
  if (event.type !== "failure" || event.error.kind === "contended" || (applied.to !== "retry_wait" && applied.to !== "paused")) return;
  d.telemetry.metrics.count(METRICS.stepRetries, { error_kind: event.error.kind });
  const bindings = { ...questBindings(d.store, questId), step_id: step.id, attempt: d.store.steps.attempts(questId, step.id) };
  d.telemetry.log
    .child(bindings)
    .warn({ error_kind: event.error.kind, to: applied.to, error: event.error.message }, "step will be retried");
}

function apply(s: Settling, event: StepEvent): Promise<boolean> {
  const { d, questId, step } = s;
  const ctx = transitionCtx(d, questId, step);
  const applied = d.life.machine.step(questId, step.id, event, ctx);
  if (event.type === "outcome" && (event.kind === "fail" || event.kind === "revise")) {
    d.life.event(questId, `step.${event.kind}`, JSON.stringify({ step: step.id, detail: event.detail.slice(0, 4000) }));
  }
  countRetry(s, event, applied);
  return drain(s, applied);
}

export function rerouted(s: Settling, result: StepResult): StepResult {
  if (result.kind !== "success") return result;
  for (const kind of ["fail", "revise"] as const) {
    const when = s.step.on[kind]?.when;
    if (when !== undefined && holdsFor({ d: s.d, questId: s.questId, stepId: s.step.id }, when, `on.${kind}.when`)) {
      return { kind, detail: result.detail };
    }
  }
  return result;
}

export function settle(s: Settling, result: StepResult): Promise<boolean> {
  if (result.kind === "wait" && result.waitBinding !== undefined) {
    const fresh = s.d.store.waits.forStep(s.questId, s.step.id) === undefined;
    const binding = s.d.store.withTx(() => {
      const bound = bindWait(
        s.d,
        { questId: s.questId, stepId: s.step.id, ...(s.step.maxWaitMin === undefined ? {} : { maxWaitMin: s.step.maxWaitMin }) },
        result.waitBinding ?? { triggers: [] },
      );
      s.d.life.machine.step(s.questId, s.step.id, eventOf(s.d, s.questId, result), transitionCtx(s.d, s.questId, s.step));
      return bound;
    });
    return (fresh ? startWaitWatch(s.d, binding) : Promise.resolve()).then(() => false);
  }
  return apply(s, eventOf(s.d, s.questId, rerouted(s, result)));
}

export function decide(s: Settling, verdict: Verdict, detail: string): Promise<boolean> {
  return apply(s, { type: "decided", verdict, detail });
}
