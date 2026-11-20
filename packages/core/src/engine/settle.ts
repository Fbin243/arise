import type { StepInput } from "@arise/sdk";
import { transitionCtx } from "../fsm/context.js";
import { stepError } from "../fsm/errors.js";
import type { Applied } from "../fsm/apply.js";
import type { DeferredEffect, StepEvent, StepResult, Verdict } from "../fsm/types.js";
import { isManualPause } from "../recovery/policy.js";
import type { PipelineDef, Step } from "../registry/schemas.js";
import type { EngineDeps, QuestOps } from "./context.js";
import { dependentsOf } from "./graph.js";

export type Inputs = Map<string, StepInput>;

export interface Settling {
  d: EngineDeps;
  ops: QuestOps;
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
      return { type: "outcome", kind: result.kind, detail: result.detail };
    case "timeout":
      if (isManualPause(d.store.stepState.pause(questId))) return { type: "suspend", detail: "paused by hand" };
      return { type: "timeout", detail: result.detail };
    case "retry":
      return { type: "failure", error: stepError("transient", result.detail) };
    case "pause":
      return { type: "failure", error: stepError("quota", result.detail) };
    case "error":
      return { type: "failure", error: result.error };
  }
}

type RouteEffect = Extract<DeferredEffect, { type: "route" }>;

async function route(s: Settling, effect: RouteEffect): Promise<boolean> {
  const { d, ops, def, step, inputs } = s;
  const rule = step.on[effect.outcome];
  if (rule === undefined) return false;
  const own = rule.maxLoops !== undefined;
  const ok = await ops.bumpLoop(
    rule.maxLoops ?? ops.limits().maxFixLoops,
    rule.exhausted ?? `${step.id} loop limit exceeded`,
    own ? { step: step.id, outcome: effect.outcome } : undefined,
  );
  if (!ok) return false;
  for (const sid of dependentsOf(def, rule.goto)) d.life.machine.step(ops.questId, sid, { type: "reset", cause: "loop" });
  const prompt = await ops.render(rule.prompt, { detail: effect.detail });
  inputs.set(rule.goto, rule.commit === undefined ? { prompt } : { prompt, commit: rule.commit });
  return true;
}

async function drain(s: Settling, applied: Applied): Promise<boolean> {
  const { d, ops, step } = s;
  let go = applied.to === "succeeded";
  for (const effect of applied.deferred) {
    switch (effect.type) {
      case "dropPoll":
        d.polls.drop(ops.questId, step.id);
        break;
      case "notify":
        await ops.notify({ kind: "info", text: effect.text, ...(effect.actions === undefined ? {} : { actions: effect.actions }) });
        break;
      case "block":
        await ops.block(effect.reason);
        break;
      case "route":
        go = await route(s, effect);
        break;
    }
  }
  return go;
}

function commit(s: Settling, event: StepEvent): Promise<boolean> {
  const { d, ops, step } = s;
  const ctx = transitionCtx(d, ops.questId, step);
  return drain(s, d.life.machine.step(ops.questId, step.id, event, ctx));
}

export function settle(s: Settling, result: StepResult): Promise<boolean> {
  return commit(s, eventOf(s.d, s.ops.questId, result));
}

export function decide(s: Settling, verdict: Verdict, detail: string): Promise<boolean> {
  return commit(s, { type: "decided", verdict, detail });
}
