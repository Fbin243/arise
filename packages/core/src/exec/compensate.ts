import { stepError } from "../fsm/errors.js";
import { plainCtx } from "../fsm/apply.js";
import type { StepEvent, StepResult } from "../fsm/types.js";
import type { PipelineDef, Step } from "../registry/schemas/pipeline.js";
import { QUEST_SCOPE } from "../store/reserved-keys.js";
import type { EngineDeps } from "./deps.js";

const MARK = "compensated";

export function hasCompensation(def: PipelineDef): boolean {
  return def.onCancel.length > 0;
}

function finished(d: EngineDeps, questId: string): Set<string> {
  const saved = d.store.stepState.mark(questId, QUEST_SCOPE, MARK);
  return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : []);
}

function detailOf(result: StepResult): string {
  return result.kind === "error" ? result.error.message : result.detail;
}

function begin(d: EngineDeps, questId: string, step: Step): void {
  const { machine } = d.life;
  if (machine.state(questId, step.id) === "pending") machine.step(questId, step.id, { type: "ready" });
  if (machine.state(questId, step.id) === "ready") machine.step(questId, step.id, { type: "start" });
}

function end(d: EngineDeps, questId: string, step: Step, result: StepResult): void {
  const { machine } = d.life;
  if (machine.state(questId, step.id) !== "running") return;
  const detail = detailOf(result);
  const event: StepEvent = { type: "outcome", kind: result.kind === "success" ? "success" : "fail", detail };
  machine.step(questId, step.id, event, plainCtx(step.id));
}

async function attempt(exec: (step: Step) => Promise<StepResult>, step: Step): Promise<StepResult> {
  try {
    return await exec(step);
  } catch (error) {
    return { kind: "error", error: stepError("fatal", error instanceof Error ? error.message : String(error)) };
  }
}

export async function runCompensation(
  d: EngineDeps,
  at: { questId: string; def: PipelineDef },
  exec: (step: Step) => Promise<StepResult>,
): Promise<void> {
  const { questId, def } = at;
  const done = finished(d, questId);
  for (const step of def.onCancel) {
    if (done.has(step.id)) continue;
    begin(d, questId, step);
    const result = await attempt(exec, step);
    end(d, questId, step, result);
    d.life.event(questId, "compensation", `${step.id}: ${result.kind === "success" ? "done" : `failed: ${detailOf(result)}`}`);
    done.add(step.id);
    d.store.stepState.setMark(questId, QUEST_SCOPE, MARK, [...done]);
  }
}
