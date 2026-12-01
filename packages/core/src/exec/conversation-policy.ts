import type { Agent } from "../registry/schemas/agent.js";
import type { EngineDeps } from "./deps.js";

export const FRESH_SESSION = "new";

const busy = new WeakMap<object, Set<string>>();

function busyOf(d: EngineDeps): Set<string> {
  const found = busy.get(d.store);
  if (found !== undefined) return found;
  const created = new Set<string>();
  busy.set(d.store, created);
  return created;
}

function questScoped(agent: Agent, name: string | undefined): boolean {
  return name === undefined && agent.permissions.workspace === "write";
}

function keyOf(agent: Agent, name: string | undefined): string | undefined {
  if (name === FRESH_SESSION) return undefined;
  return name ?? `agent:${agent.id}`;
}

export function conversationSession(d: EngineDeps, questId: string, agent: Agent, name: string | undefined): string | undefined {
  if (questScoped(agent, name)) return d.store.quests.must(questId).session_id ?? undefined;
  const key = keyOf(agent, name);
  return key === undefined ? undefined : d.store.stepState.session(questId, key);
}

export function claimConversation(d: EngineDeps, sessionId: string | undefined): string | undefined {
  if (sessionId === undefined) return undefined;
  const held = busyOf(d);
  if (held.has(sessionId)) return undefined;
  held.add(sessionId);
  return sessionId;
}

export function releaseConversation(d: EngineDeps, sessionId: string | undefined): void {
  if (sessionId !== undefined) busyOf(d).delete(sessionId);
}

export function rememberConversation(
  d: EngineDeps,
  questId: string,
  agent: Agent,
  input: { name: string | undefined; sessionId: string },
): void {
  if (questScoped(agent, input.name)) {
    d.life.setSession(questId, input.sessionId);
    return;
  }
  const key = keyOf(agent, input.name);
  if (key !== undefined) d.store.stepState.setSession(questId, key, input.sessionId);
}
