import type { AgentRunResult } from "@arise/sdk/ports";
import type { AgentCall, AgentLink } from "../repo-port.js";
import type { Agent } from "../registry/schemas/agent.js";
import type { EngineDeps } from "./deps.js";

interface CallInput {
  questId: string;
  stepId: string;
  directory: string;
  checkpoint: string | undefined;
}

export function agentCall(agent: Agent, input: CallInput): AgentCall {
  return {
    questId: input.questId,
    stepId: input.stepId,
    agent: agent.id,
    write: agent.permissions.workspace === "write",
    dir: input.directory,
    checkpoint: input.checkpoint,
  };
}

function linksOf(d: EngineDeps, call: AgentCall): readonly AgentLink[] {
  return d.store.quests.must(call.questId).repo_id === null ? [] : d.ports.repo.links;
}

export function aroundAgent(d: EngineDeps, call: AgentCall, run: () => Promise<AgentRunResult>): Promise<AgentRunResult> {
  return linksOf(d, call).reduceRight((next, link) => {
    const { around } = link;
    return around === undefined ? next : () => around.call(link, call, next);
  }, run)();
}

export async function afterAgent(d: EngineDeps, call: AgentCall): Promise<void> {
  for (const link of linksOf(d, call)) await link.after?.(call);
}
