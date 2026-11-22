import type { AgentRunResult } from "@arise/sdk/ports";
import type { EngineDeps } from "./deps.js";
import { block } from "./human.js";

export function beginAgentActivity(d: EngineDeps, questId: string): void {
  d.life.setActivity(questId, "active");
}

export async function finishAgentActivity(d: EngineDeps, questId: string, agent: string, result: AgentRunResult): Promise<void> {
  d.life.event(questId, `agent:${agent}`, result.text);
  d.life.setActivity(questId, result.needsInput ? "waiting_input" : "idle");
  if (result.needsInput) await block(d, questId, `${agent} needs input`);
}
