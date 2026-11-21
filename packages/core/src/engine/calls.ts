import { ConfigError } from "../fsm/errors.js";
import { callKind } from "../store/links.js";
import type { Store } from "../store/index.js";
import type { EngineDeps } from "./deps.js";
import type { StepScope } from "./step-scope.js";

export interface CallRequest {
  pipeline: string;
  repo?: string | undefined;
  prompt: string;
  facts: Record<string, unknown>;
  labels: Record<string, string>;
  result?: string | undefined;
}

export type CallState =
  | { state: "running"; questId: string }
  | { state: "done"; questId: string; steps: Record<string, Record<string, unknown>>; result: Record<string, unknown> }
  | { state: "failed"; questId: string; detail: string };

export const MAX_CALL_DEPTH = 8;

export function callDepth(store: Store, questId: string): number {
  let depth = 0;
  const seen = new Set<string>([questId]);
  for (
    let parent = store.links.callParents(questId)[0];
    parent !== undefined && !seen.has(parent);
    parent = store.links.callParents(parent)[0]
  ) {
    seen.add(parent);
    depth++;
  }
  return depth;
}

function markOf(slot: number | undefined): string {
  return slot === undefined ? "call" : `call.${String(slot)}`;
}

function tokenOf(d: EngineDeps, s: StepScope): string {
  const name = markOf(s.slot);
  const saved = d.store.stepState.mark(s.questId, s.step.id, name);
  if (typeof saved === "string") return saved;
  const token = d.store.id();
  d.store.stepState.setMark(s.questId, s.step.id, name, token);
  return token;
}

function stateOf(d: EngineDeps, childId: string, result: string | undefined): CallState {
  const child = d.store.quests.must(childId);
  if (child.completed) {
    const steps = d.store.outputs.all(childId);
    return { state: "done", questId: childId, steps, result: result === undefined ? {} : (steps[result] ?? {}) };
  }
  if (child.terminated) return { state: "failed", questId: childId, detail: `child quest ${childId.slice(0, 8)} was stopped` };
  return { state: "running", questId: childId };
}

export async function ensureCall(s: StepScope, request: CallRequest): Promise<CallState> {
  const { d, questId, step } = s;
  const kind = callKind(step.id, tokenOf(d, s), s.slot);
  const known = d.store.links.children(questId, kind)[0];
  if (known !== undefined) return stateOf(d, known, request.result);
  if (callDepth(d.store, questId) >= MAX_CALL_DEPTH) {
    throw new ConfigError(
      `pipeline.call is nested more than ${String(MAX_CALL_DEPTH)} levels deep; check for a pipeline that calls itself`,
    );
  }
  if (d.startPipeline === undefined) throw new ConfigError("pipeline.call is unavailable: this runtime cannot start pipelines");
  const childId = await d.startPipeline({
    pipeline: request.pipeline,
    prompt: request.prompt,
    facts: request.facts,
    labels: request.labels,
    parent: questId,
    link: kind,
    ...(request.repo === undefined ? {} : { repo: request.repo }),
  });
  return stateOf(d, childId, request.result);
}
