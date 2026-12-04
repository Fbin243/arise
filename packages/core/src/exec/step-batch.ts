import { haltsExecution, isSettled } from "../fsm/quest.js";
import type { StepResult } from "../fsm/types.js";
import type { StepState } from "../fsm/types.js";
import type { ContinuePlan } from "../recovery/continue.js";
import { parsePause } from "../recovery/policy.js";
import { required } from "../required.js";
import type { PipelineDef, Step } from "../registry/schemas/pipeline.js";
import type { EngineDeps } from "./deps.js";
import { ancestorsOf } from "./graph.js";
import { parallelSafe } from "./run-action.js";
import { type Inputs, settle } from "./settle.js";
import { holdsFor } from "./step-expr.js";

export function statesOf(d: EngineDeps, questId: string): Map<string, StepState> {
  return d.life.machine.states(questId);
}

export function restoreInputs(d: EngineDeps, questId: string, def: PipelineDef, inputs: Inputs): void {
  for (const step of def.steps) {
    const value = d.store.stepState.mark(questId, step.id, "next_input");
    if (typeof value !== "object" || value === null || inputs.has(step.id)) continue;
    const prompt = Reflect.get(value, "prompt");
    const checkpoint = Reflect.get(value, "checkpoint");
    if (typeof prompt !== "string") continue;
    inputs.set(step.id, { prompt, ...(typeof checkpoint === "string" ? { checkpoint } : {}) });
  }
}

export function resetSteps(d: EngineDeps, questId: string, ids: string[], cause: "guidance" | "rewind"): void {
  for (const id of ids) d.life.machine.step(questId, id, { type: "reset", cause });
}

export function assumeAncestors(d: EngineDeps, questId: string, def: PipelineDef, id: string): void {
  const states = statesOf(d, questId);
  for (const a of ancestorsOf(def, id)) {
    if (!isSettled(states.get(a) ?? "pending")) d.life.machine.step(questId, a, { type: "assume" });
  }
}

export function isStopped(d: EngineDeps, questId: string): boolean {
  const q = d.store.quests.must(questId);
  return haltsExecution({
    steps: [],
    completed: Boolean(q.completed),
    terminated: Boolean(q.terminated),
    needsHuman: Boolean(q.needs_human),
    pause: parsePause(d.store.stepState.pause(questId))?.reason,
  });
}

export function readySteps(d: EngineDeps, questId: string, def: PipelineDef): Step[] {
  const states = statesOf(d, questId);
  const state = (id: string): StepState => states.get(id) ?? "pending";
  const ready = def.steps.filter(
    (s) => state(s.id) === "ready" || (state(s.id) === "pending" && s.needs.every((n) => isSettled(state(n)))),
  );
  const safe = ready.filter((s) => parallelSafe(d, s));
  if (safe.length > 1) return safe;
  return ready.slice(0, 1);
}

export function skippedByWhen(d: EngineDeps, at: { questId: string; def: PipelineDef }, batch: Step[], plan: ContinuePlan): Step[] {
  return batch.filter((step) => {
    if (step.when === undefined) return false;
    const given = plan.inputs.has(step.id) || plan.force.has(step.id);
    const prompt = plan.inputs.get(step.id)?.prompt;
    return !holdsFor({ d, questId: at.questId, stepId: step.id, input: { given, prompt } }, step.when, "when");
  });
}

export function beginSteps(d: EngineDeps, questId: string, batch: Step[]): void {
  const { machine } = d.life;
  for (const step of batch) {
    if (machine.state(questId, step.id) === "pending") machine.step(questId, step.id, { type: "ready" });
    machine.step(questId, step.id, { type: "start" });
  }
}

export function waitingSteps(d: EngineDeps, questId: string, def: PipelineDef): Step[] {
  const states = statesOf(d, questId);
  return def.steps.filter((s) => s.uses !== "approval" && states.get(s.id) === "waiting");
}

export function wokenSteps(d: EngineDeps, questId: string, def: PipelineDef): Set<string> {
  const out = new Set<string>();
  for (const step of def.steps) {
    if (d.life.machine.state(questId, step.id) !== "ready") continue;
    if (d.store.stepState.waitingSince(questId, step.id) === undefined) continue;
    out.add(step.id);
  }
  return out;
}

export function waitExpired(d: EngineDeps, questId: string, step: Step): boolean {
  if (step.maxWaitMin === undefined) return false;
  const row = d.store.steps.list(questId).find((r) => r.step_id === step.id);
  const since = row?.entered_at ?? row?.updated_at ?? Date.now();
  return Date.now() - since >= step.maxWaitMin * 60_000;
}

export async function settleBatch(
  d: EngineDeps,
  at: { questId: string; def: PipelineDef },
  done: { batch: Step[]; outs: StepResult[] },
  inputs: Inputs,
): Promise<boolean> {
  let go = true;
  for (const [i, step] of done.batch.entries()) {
    if (d.store.quests.must(at.questId).terminated) return false;
    const result = required(done.outs[i], "outcome");
    if (go) go = await settle({ d, questId: at.questId, def: at.def, step, inputs }, result);
    else resetSteps(d, at.questId, [step.id], "rewind");
  }
  return go;
}
