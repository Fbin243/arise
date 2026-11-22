import type { EngineDeps } from "./deps.js";
import type { Attempted } from "./model-fallback.js";

export function recordAgentCost(d: EngineDeps, questId: string, stepId: string, call: { agent: string; result: Attempted }): void {
  const { res, used } = call.result;
  d.life.recordCost(questId, {
    agent: call.agent,
    usd: res.costUsd,
    tokens: res.tokens,
    model: res.model ?? used,
    step: stepId,
    sessionId: res.sessionId,
  });
}
