import type { EngineDeps, QuestOps } from "../engine/context.js";
import { dependentsOf } from "../engine/graph.js";
import type { Inputs } from "../engine/settle.js";
import type { StepEvent, StepState } from "../fsm/types.js";
import type { PipelineDef, Step } from "../registry/schemas.js";
import { type PauseInfo, parsePause } from "./policy.js";

export interface ContinueOpts {
  halted?: boolean;
  reset?: string[];
  goto?: string;
  text?: string;
}

export interface ContinuePlan {
  inputs: Inputs;
  force: Set<string>;
  resumed: Set<string>;
}

const RESETTABLE: readonly StepState[] = ["running", "failed", "retry_wait", "paused"];

export function resumePrompt(cause: string): string {
  const why = cause === "daemon restart" ? "The daemon restarted mid-step." : `The previous attempt at this step stopped: ${cause}.`;
  return `${why} Continue where you left off; do not redo work that is already finished.`;
}

function resumable(ops: QuestOps, step: Step): boolean {
  if (step.kind !== "agent" || step.bot === undefined) return false;
  return ops.bot(step.bot)?.access === "worktree-write" && ops.quest().session_id !== null;
}

function causesOf(d: EngineDeps, questId: string, def: PipelineDef, opts: ContinueOpts, pause: PauseInfo | undefined): Map<string, string> {
  const rows = new Map(d.store.steps.list(questId).map((r) => [r.step_id, r]));
  const states = d.life.machine.states(questId);
  const resettable = new Set<StepState>(opts.halted === true ? [...RESETTABLE, "needs_human"] : RESETTABLE);
  const causes = new Map<string, string>();
  for (const step of def.steps) {
    const state = states.get(step.id) ?? "pending";
    if (!resettable.has(state)) continue;
    const row = rows.get(step.id);
    causes.set(step.id, state === "running" ? "daemon restart" : (row?.detail ?? row?.status ?? state));
  }
  if (pause !== undefined && pause.step !== "" && !causes.has(pause.step)) causes.set(pause.step, pause.detail);
  for (const sid of opts.reset ?? []) if (!causes.has(sid)) causes.set(sid, "retried by hand");
  return causes;
}

function wake(state: StepState): StepEvent {
  if (state === "retry_wait") return { type: "timer" };
  if (state === "paused") return { type: "resume" };
  return { type: "reset", cause: "resume" };
}

function gotoTarget(d: EngineDeps, questId: string, def: PipelineDef, opts: ContinueOpts, plan: ContinuePlan): void {
  if (opts.goto === undefined) return;
  for (const sid of dependentsOf(def, opts.goto)) d.life.machine.step(questId, sid, { type: "reset", cause: "goto" });
  plan.force.add(opts.goto);
  if (opts.text !== undefined && opts.text.trim() !== "") plan.inputs.set(opts.goto, { prompt: opts.text });
}

function endPause(d: EngineDeps, questId: string, pause: PauseInfo | undefined): void {
  if (pause === undefined) return;
  d.life.machine.clearPause(questId);
  if (pause.reason !== "retry") d.life.resumeClock(questId);
  const ended = { quota: "quota pause ended", manual: "resumed by hand", retry: "retry backoff elapsed" };
  d.life.event(questId, "resumed", ended[pause.reason]);
}

export function planContinue(d: EngineDeps, ops: QuestOps, def: PipelineDef, opts: ContinueOpts = {}): ContinuePlan {
  const id = ops.questId;
  const plan: ContinuePlan = { inputs: new Map(), force: new Set(), resumed: new Set() };
  const pause = parsePause(d.store.stepState.pause(id));
  const states = d.life.machine.states(id);
  const wasRunning = new Set([...states].filter(([, state]) => state === "running").map(([stepId]) => stepId));
  for (const [sid, cause] of causesOf(d, id, def, opts, pause)) {
    const step = def.steps.find((s) => s.id === sid);
    if (step === undefined) continue;
    d.life.machine.step(id, sid, wake(states.get(sid) ?? "pending"));
    plan.force.add(sid);
    if (step.kind === "wait" && wasRunning.has(sid)) plan.resumed.add(sid);
    else if (resumable(ops, step)) plan.inputs.set(sid, { prompt: resumePrompt(cause) });
  }
  gotoTarget(d, id, def, opts, plan);
  endPause(d, id, pause);
  return plan;
}
