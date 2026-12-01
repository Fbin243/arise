import type { Agent } from "../registry/schemas/agent.js";
import type { EngineDeps } from "./deps.js";

export function conversationSession(d: EngineDeps, questId: string, agent: Agent, name: string | undefined): string | undefined {
  if (name !== undefined) return d.store.stepState.session(questId, name);
  return agent.permissions.workspace === "write" ? (d.store.quests.must(questId).session_id ?? undefined) : undefined;
}

export function rememberConversation(
  d: EngineDeps,
  questId: string,
  agent: Agent,
  input: { name: string | undefined; sessionId: string; step?: string },
): void {
  if (input.name !== undefined) d.store.stepState.setSession(questId, input.name, input.sessionId, { agent: agent.id, step: input.step });
  else if (agent.permissions.workspace === "write") d.life.setSession(questId, input.sessionId);
}
