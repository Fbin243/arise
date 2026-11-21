import { ExprError, parseExpr } from "../expr/expr.js";
import { ConfigError } from "../fsm/errors.js";
import type { EngineDeps } from "./deps.js";

export interface ExprScope {
  d: EngineDeps;
  questId: string;
  stepId: string;
  input?: { given: boolean; prompt?: string | undefined };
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
  return {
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
