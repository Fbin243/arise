import { ExprError, parseExpr } from "../expr/expr.js";
import { eventContext } from "../event-context.js";
import type { BusEvent } from "@arise/sdk/plugin";
import { ConfigError } from "../fsm/errors.js";
import { QUEST_SCOPE } from "../store/reserved-keys.js";
import type { EngineDeps } from "./deps.js";

export interface ExprScope {
  d: EngineDeps;
  questId: string;
  stepId: string;
  input?: { given: boolean; prompt?: string | undefined };
}

export const LAST_EVENT_MARK = "last_event";

export function lastEvent(d: EngineDeps, questId: string): Pick<BusEvent, "name" | "payload" | "source" | "key"> {
  const saved = d.store.stepState.mark(questId, QUEST_SCOPE, LAST_EVENT_MARK);
  if (typeof saved !== "object" || saved === null) return { name: "", payload: {}, source: "", key: null };
  const name = Reflect.get(saved, "name");
  const payload = Reflect.get(saved, "payload");
  const source = Reflect.get(saved, "source");
  const key = Reflect.get(saved, "key");
  return {
    name: typeof name === "string" ? name : "",
    source: typeof source === "string" ? source : "",
    key: typeof key === "string" ? key : null,
    payload: typeof payload === "object" && payload !== null && !Array.isArray(payload) ? Object.fromEntries(Object.entries(payload)) : {},
  };
}

export function stepExprContext(s: ExprScope): Record<string, unknown> {
  const { d, questId } = s;
  const q = d.store.quests.must(questId);
  const outputs = d.store.outputs.all(questId);
  const states = d.life.machine.states(questId);
  const steps: Record<string, unknown> = {};
  for (const id of new Set([...Object.keys(outputs), ...states.keys()])) {
    steps[id] = { state: states.get(id) ?? "pending", outputs: outputs[id] ?? {} };
  }
  const last = lastEvent(d, questId);
  return {
    ...eventContext(last),
    quest: { id: q.id, title: q.title, prompt: q.prompt, pipeline: q.pipeline, stage: q.stage, fixLoops: q.fix_loops },
    facts: d.store.facts.all(questId),
    labels: d.store.labels.all(questId),
    steps,
    input: s.input ?? { given: false },
  };
}

export function holdsFor(s: ExprScope, source: string, where: string): boolean {
  try {
    return parseExpr(source).evaluate(stepExprContext(s));
  } catch (error) {
    if (error instanceof ExprError) throw new ConfigError(`step ${s.stepId} ${where}: ${error.message}`);
    throw error;
  }
}
