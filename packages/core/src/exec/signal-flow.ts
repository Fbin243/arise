import type { SignalResult } from "@arise/sdk/plugin";
import type { ContinuePlan } from "../recovery/continue.js";
import type { PipelineDef, Step } from "../registry/schemas/pipeline.js";
import type { EngineDeps } from "./deps.js";
import { type Inputs, type Settling, decide } from "./settle.js";

export interface SignalOutcome {
  ok: boolean;
  error?: string;
  rerun: boolean;
}

export async function applySignal(
  d: EngineDeps,
  at: { questId: string; def: PipelineDef; step: Step },
  res: SignalResult,
  loop: (plan: ContinuePlan) => Promise<void>,
): Promise<SignalOutcome> {
  const { questId, def, step } = at;
  const { store, life } = d;
  const planOf = (given: Inputs): ContinuePlan => ({ inputs: given, force: new Set(), resumed: new Set() });
  if (store.quests.must(questId).needs_human) life.resolveHuman(questId);
  if (res.rerun) {
    life.machine.step(questId, step.id, { type: "decided", verdict: "rerun", detail: res.detail ?? "" });
    return { ok: true, rerun: true };
  }
  const inputs: Inputs = new Map();
  const scope: Settling = { d, questId, def, step, inputs };
  if (res.status === "revise") {
    if (await decide(scope, "revise", res.detail ?? "")) await loop(planOf(inputs));
    return { ok: true, rerun: false };
  }
  if (res.status === "fail") {
    await decide(scope, "fail", res.detail ?? "rejected");
    return { ok: true, rerun: false };
  }
  if (res.status === "success") {
    await decide(scope, "success", res.detail ?? "approved");
    if (res.event !== undefined) life.event(questId, res.event.kind, res.event.detail);
    await loop(planOf(new Map()));
  }
  return { ok: true, rerun: false };
}
