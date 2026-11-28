import type { ActionResult, SignalResult, StepInput, StepSignal } from "@arise/sdk/plugin";
import type { ActionEntry } from "../actions/registry.js";
import { agentInfo, agentOf } from "../registry/agents.js";
import { enterNamed, keepHolds, leave } from "./holds.js";
import type { PipelineDef, Step } from "../registry/schemas/pipeline.js";
import type { EngineDeps } from "./deps.js";
import { runMap, type Slot } from "./map-run.js";
import { resolveWith } from "./quest-vars.js";
import { stepContext } from "./step-context.js";
import type { StepScope } from "./step-scope.js";
import { applyGuardrails } from "./guardrails.js";
import { z } from "zod";
import { WaitOptionsSchema } from "../registry/action-options.js";
import type { ActionStepResult } from "../fsm/types.js";
import { jsonSchema } from "../actions/json-schema.js";

const OutputsSchema = z.record(z.string(), z.unknown());

const ResultSchema = z.strictObject({
  kind: z.enum(["success", "fail", "revise", "wait", "halt", "timeout", "retry", "pause"]),
  detail: z.string(),
  outputs: OutputsSchema.optional(),
  needsHuman: z.boolean().optional(),
});

export interface ActionRun {
  d: EngineDeps;
  questId: string;
  step: Step;
  def: PipelineDef;
  input?: StepInput | undefined;
  entering?: boolean;
}

function sourceOf(step: Step, entry: ActionEntry, questId: string): string {
  if (entry.owner !== undefined) return `ext:${entry.owner}`;
  return step.uses === "script" ? `script:${step.id}` : `quest:${questId}`;
}

function scopeOf(a: ActionRun, entry: ActionEntry, slot?: Slot): StepScope {
  return {
    d: a.d,
    questId: a.questId,
    step: a.step,
    input: a.input,
    entering: a.entering ?? false,
    run: a.d.runs.of(a.questId, a.step.id),
    source: sourceOf(a.step, entry, a.questId),
    ...(slot === undefined ? {} : { slot: slot.index }),
  };
}

function record(a: ActionRun, outputs: Record<string, unknown> | undefined, snapshot = false): void {
  if (outputs === undefined) return;
  const { store } = a.d;
  const attempt = store.steps.attempts(a.questId, a.step.id);
  if (snapshot) store.outputs.snapshot(a.questId, a.step.id, attempt, outputs);
  else store.outputs.setAll(a.questId, a.step.id, attempt, outputs);
}

function stepHolder(a: ActionRun, slot?: Slot): string {
  return slot === undefined ? `${a.questId}:${a.step.id}` : `${a.questId}:${a.step.id}:${String(slot.index)}`;
}

function takeStepHold(a: ActionRun, now: number, slot?: Slot): ReturnType<typeof enterNamed> {
  const ref = a.step.with["agent"];
  const agent = typeof ref === "string" ? agentOf(a.d.agents, ref) : undefined;
  return enterNamed({
    store: a.d.store,
    holder: stepHolder(a, slot),
    now,
    limits: a.d.config.limits.semaphores,
    ...(agent === undefined ? {} : { agent: agent.id, runtime: agent.runtime }),
    ...(agent?.model === undefined ? {} : { model: agent.model }),
  });
}

async function runOne(a: ActionRun, slot?: Slot): Promise<ActionStepResult> {
  const taken = takeStepHold(a, Date.now(), slot);
  if ("blocked" in taken) return { kind: "retry", detail: `waiting for semaphore ${taken.blocked}`, contended: taken.blocked };
  const stopKeeping = keepHolds(a.d.store, taken.hold);
  try {
    const entry = a.d.actions.must(a.step.uses);
    const scope = scopeOf(a, entry, slot);
    const resolved = resolveWith(a.d, a.questId, a.step.with, slot === undefined ? {} : { [slot.as]: slot.item, index: slot.index });
    const before = await applyGuardrails({ d: a.d, questId: a.questId, stepId: a.step.id, point: "beforeStep", input: resolved });
    const result = await entry.def.run({ ...stepContext(scope, entry), with: before.input });
    const after = await applyGuardrails({ d: a.d, questId: a.questId, stepId: a.step.id, point: "afterStep", input: { ...result } });
    const checked = ResultSchema.parse(after.input);
    const final: ActionResult = {
      kind: checked.kind,
      detail: checked.detail,
      ...(checked.outputs === undefined ? {} : { outputs: OutputsSchema.parse(entry.def.outputs.parse(checked.outputs)) }),
      ...(checked.needsHuman === undefined ? {} : { needsHuman: checked.needsHuman }),
    };
    if (a.step.uses === "agent" && final.kind === "success" && before.input["outputs"] !== undefined) {
      jsonSchema(OutputsSchema.parse(before.input["outputs"])).parse(final.outputs);
    }
    if (slot === undefined) record(a, final.outputs, a.step.uses === "agent" && before.input["outputs"] !== undefined);
    if (a.step.uses === "wait" && final.kind === "wait") return { ...final, waitBinding: WaitOptionsSchema.parse(before.input) };
    return scope.run.needsHuman && final.kind === "wait" ? { ...final, needsHuman: true } : final;
  } finally {
    stopKeeping();
    leave(a.d.store, taken.hold);
  }
}

export async function runAction(a: ActionRun): Promise<ActionStepResult> {
  if (a.step.map === undefined) return runOne(a);
  const result = await runMap({ d: a.d, questId: a.questId, step: a.step, parallel: parallelSafe(a.d, a.step) }, (slot) => runOne(a, slot));
  record(a, result.outputs);
  return result;
}

export async function signalAction(a: ActionRun, signal: StepSignal): Promise<SignalResult | undefined> {
  const entry = a.d.actions.must(a.step.uses);
  if (entry.def.signal === undefined) return undefined;
  const resolved = await resolveWith(a.d, a.questId, a.step.with);
  const result = await entry.def.signal({ ...stepContext(scopeOf(a, entry), entry), with: resolved }, signal);
  record(a, result.outputs);
  return result;
}

export function hasSignal(d: EngineDeps, step: Step): boolean {
  return d.actions.must(step.uses).def.signal !== undefined;
}

export function parallelSafe(d: EngineDeps, step: Step): boolean {
  return d.actions.get(step.uses)?.def.parallelSafe(step.with, { agent: (ref) => agentInfo(d.agents, ref) }) ?? false;
}
