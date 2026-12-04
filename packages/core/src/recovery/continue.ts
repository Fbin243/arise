import type { EngineDeps } from "../exec/deps.js";
import { dependentsOf } from "../exec/graph.js";
import type { Inputs } from "../exec/settle.js";
import type { StepEvent, StepState } from "../fsm/types.js";
import { agentOf } from "../registry/agents.js";
import type { PipelineDef, Step } from "../registry/schemas/pipeline.js";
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

function resumable(d: EngineDeps, questId: string, step: Step): boolean {
  const ref = step.with["agent"];
  if (step.uses !== "agent" || typeof ref !== "string") return false;
  return agentOf(d.agents, ref)?.permissions.workspace === "write" && d.store.quests.must(questId).session_id !== null;
}

function causesOf(
  d: EngineDeps,
  args: { questId: string; def: PipelineDef; opts: ContinueOpts; pause: PauseInfo | undefined },
): Map<string, string> {
  const { questId, def, opts, pause } = args;
  const rows = new Map(d.store.steps.list(questId).map((r) => [r.step_id, r]));
  const states = d.life.machine.states(questId);
  const resettable = new Set<StepState>(opts.halted === true ? [...RESETTABLE, "needs_human"] : RESETTABLE);
  if (opts.goto !== undefined) resettable.delete("running");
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

function gotoTarget(d: EngineDeps, args: { questId: string; def: PipelineDef; opts: ContinueOpts; plan: ContinuePlan }): void {
  const { questId, def, opts, plan } = args;
  if (opts.goto === undefined) return;
  for (const [sid, state] of d.life.machine.states(questId)) {
    if (state === "running") d.life.machine.step(questId, sid, { type: "reset", cause: "goto" });
  }
  for (const sid of dependentsOf(def, opts.goto)) d.life.machine.step(questId, sid, { type: "reset", cause: "goto" });
  plan.force.add(opts.goto);
  if (opts.text !== undefined && opts.text.trim() !== "") plan.inputs.set(opts.goto, { prompt: opts.text });
}

function endPause(d: EngineDeps, questId: string, pause: PauseInfo | undefined): void {
  if (pause === undefined) return;
  d.life.machine.clearPause(questId);
  if (pause.reason !== "retry") d.life.resumeClock(questId);
  const ended = { quota: "quota pause ended", manual: "resumed by hand", retry: "retry backoff elapsed" };
  if (pause.queued !== true) d.life.event(questId, "resumed", ended[pause.reason]);
}

export function planContinue(d: EngineDeps, id: string, def: PipelineDef, opts: ContinueOpts = {}): ContinuePlan {
  const plan: ContinuePlan = { inputs: new Map(), force: new Set(), resumed: new Set() };
  const pause = parsePause(d.store.stepState.pause(id));
  const states = d.life.machine.states(id);
  const wasRunning = new Set([...states].filter(([, state]) => state === "running").map(([stepId]) => stepId));
  for (const [sid, cause] of causesOf(d, { questId: id, def, opts, pause })) {
    const step = def.steps.find((s) => s.id === sid);
    if (step === undefined) continue;
    d.life.machine.step(id, sid, wake(states.get(sid) ?? "pending"));
    plan.force.add(sid);
    if (step.uses === "wait" && wasRunning.has(sid)) plan.resumed.add(sid);
    else if (resumable(d, id, step)) plan.inputs.set(sid, { prompt: resumePrompt(cause) });
  }
  gotoTarget(d, { questId: id, def, opts, plan });
  endPause(d, id, pause);
  return plan;
}
