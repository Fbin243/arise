import type { Store } from "../store/index.js";
import type { WaitBinding } from "../store/wait-bindings.js";
import { JOB_QUEST_ADVANCE, JOB_WAIT_RESOLVE } from "../jobs/kinds.js";
import type { EngineDeps } from "./deps.js";
import type { PipelineDef, Step } from "../registry/schemas/pipeline.js";
import { transitionCtx } from "../fsm/context.js";
import { dependentsOf } from "./graph.js";
import { limitsOf } from "./limits.js";
import { renderTemplate } from "./quest-vars.js";
import { QUEST_SCOPE } from "../store/reserved-keys.js";
import { rerouted } from "./settle.js";
import { LAST_EVENT_MARK } from "./step-expr.js";
import { notify } from "./human.js";
import { ignoreFailure } from "@arise/sdk/ports";
import type { LoopOutcome, DeferredEffect } from "../fsm/types.js";
import type { BusEvent } from "@arise/sdk/plugin";

export interface WaitScope {
  token: string;
  triggerId: string;
  eventId: string;
}

interface Resolution {
  binding: WaitBinding;
  def: PipelineDef;
  step: Step;
  event: BusEvent;
  outcome: "success" | "fail";
  detail: string;
}

export function offerWaitResolution(store: Store, scope: WaitScope, outcome: "success" | "fail"): void {
  const trigger = store.triggers.get(scope.triggerId);
  const binding = store.waits.get(scope.token);
  if (trigger?.waitToken !== scope.token) throw new Error("wait.resolve is only available from an attempt-bound trigger");
  if (binding === undefined || store.stepState.state(binding.questId, binding.stepId) !== "waiting") return;
  if (store.events.position(scope.eventId) <= binding.cursor) return;
  const quest = store.quests.must(binding.questId);
  if (quest.completed || quest.terminated) return;
  store.withTx(() => {
    store.waits.candidate({ ...scope, outcome });
    store.jobs.enqueue({ kind: JOB_WAIT_RESOLVE, payload: { token: scope.token }, runAt: Date.now(), dedupeKey: `resolve:${scope.token}` });
  });
}

function routeWait(d: EngineDeps, at: { binding: WaitBinding; def: PipelineDef; step: Step }, outcome: LoopOutcome, detail: string): void {
  const { binding, def, step } = at;
  const rule = step.on[outcome];
  if (rule === undefined) return;
  const total = d.life.bumpFixLoop(binding.questId);
  const count = rule.maxLoops === undefined ? total : d.life.machine.bumpLoop(binding.questId, step.id, outcome);
  const max = rule.maxLoops ?? limitsOf(d, binding.questId).maxFixLoops;
  if (count > max) {
    d.life.needsHuman(binding.questId, rule.exhausted ?? `${step.id} loop limit exceeded`);
    return;
  }
  for (const id of dependentsOf(def, rule.goto)) d.life.machine.step(binding.questId, id, { type: "reset", cause: "loop" });
  d.store.stepState.setMark(binding.questId, rule.goto, "next_input", {
    prompt: renderTemplate(d, binding.questId, rule.prompt, { detail }),
    ...(rule.checkpoint === undefined ? {} : { checkpoint: rule.checkpoint }),
  });
}

function resolutionOf(d: EngineDeps, def: PipelineDef, token: string): Resolution | undefined {
  const binding = d.store.waits.get(token);
  if (binding === undefined) return undefined;
  if (d.store.waits.pending(token)) {
    d.store.jobs.enqueue({ kind: JOB_WAIT_RESOLVE, payload: { token }, runAt: Date.now() + 1000, dedupeKey: `resolve:${token}` });
    return undefined;
  }
  const choice = d.store.waits.choice(token);
  const step = def.steps.find((item) => item.id === binding.stepId);
  const event = choice === undefined ? undefined : d.store.events.get(choice.eventId);
  if (choice === undefined || event === undefined || step === undefined) return undefined;
  const text = event.payload["text"];
  const failure = typeof text === "string" && text.trim() !== "" ? text : JSON.stringify(event.payload);
  const detail = choice.outcome === "success" ? event.name : `${event.name}: ${failure}`;
  return { binding, def, step, event, outcome: choice.outcome, detail };
}

function resolveEffects(d: EngineDeps, resolution: Resolution, effects: DeferredEffect[]): void {
  const { binding, def, step, detail } = resolution;
  for (const effect of effects) {
    if (effect.type === "route") routeWait(d, { binding, def, step }, effect.outcome, detail);
    if (effect.type === "block") d.life.needsHuman(binding.questId, effect.reason);
  }
}

function applyWait(d: EngineDeps, resolution: Resolution): boolean {
  const { binding, def, step, event, outcome, detail } = resolution;
  return d.store.withTx(() => {
    const quest = d.store.quests.must(binding.questId);
    if (quest.completed || quest.terminated || d.store.waits.get(binding.token) === undefined) return false;
    if (d.life.machine.state(binding.questId, step.id) !== "waiting") return false;
    d.store.outputs.setAll(binding.questId, step.id, d.store.steps.attempts(binding.questId, step.id), {
      event: event.name,
      payload: event.payload,
    });
    d.store.stepState.setMark(binding.questId, QUEST_SCOPE, LAST_EVENT_MARK, {
      name: event.name,
      payload: event.payload,
      source: event.source,
      key: event.key,
    });
    const result = rerouted({ d, questId: binding.questId, def, step, inputs: new Map() }, { kind: outcome, detail });
    if (result.kind !== "success" && result.kind !== "fail" && result.kind !== "revise") throw new Error("invalid wait resolution");
    const applied = d.life.machine.step(
      binding.questId,
      step.id,
      { type: "outcome", kind: result.kind, detail },
      transitionCtx(d, binding.questId, step),
    );
    resolveEffects(d, resolution, applied.deferred);
    d.watches.drop(binding.questId, step.id);
    d.store.stepState.setMark(binding.questId, QUEST_SCOPE, "wait_ready", true);
    d.store.jobs.enqueue({
      kind: JOB_QUEST_ADVANCE,
      payload: { questId: binding.questId },
      runAt: Date.now(),
      dedupeKey: `advance:${binding.questId}`,
    });
    return true;
  });
}

export async function finishWaitResolution(d: EngineDeps, def: PipelineDef, token: string): Promise<boolean> {
  const resolution = resolutionOf(d, def, token);
  if (resolution === undefined) return false;
  const { binding, detail } = resolution;
  const committed = applyWait(d, resolution);
  const quest = d.store.quests.must(binding.questId);
  if (committed && quest.needs_human) {
    await ignoreFailure(
      notify(d, binding.questId, { kind: "needs_human", text: quest.needs_human_reason ?? detail, actions: ["retry", "stop"] }),
      (message) => {
        d.life.event(binding.questId, "notify", message);
      },
    );
  }
  return committed;
}
