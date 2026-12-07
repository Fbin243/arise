import { z } from "zod";
import type { EngineDeps } from "./deps.js";
import { mustAgent, runAgent } from "./agent-run.js";
import { budgetReason, limitsOf } from "./limits.js";
import { jsonSchema } from "../actions/json-schema.js";
import { abortSession, runtimeScope } from "../runtime/sessions.js";
import { enterNamed, enterQuest, keepHolds, leave } from "./holds.js";
import type { Store } from "../store/index.js";

const ConversationSchema = z.object({
  agent: z.string(),
  sessionId: z.string().optional(),
  skills: z.array(z.string()).default([]),
  tools: z.array(z.string()).default([]),
  mcps: z.array(z.string()).default([]),
  outputSchema: z.record(z.string(), z.unknown()).optional(),
});

export function agentConversation(d: EngineDeps, questId: string, stepId: string) {
  const parsed = ConversationSchema.safeParse(d.store.stepState.mark(questId, stepId, "agent.conversation"));
  return parsed.success ? parsed.data : undefined;
}

export function continuationProblem(d: EngineDeps, questId: string): string | null {
  const quest = d.store.quests.must(questId);
  if (quest.completed || quest.terminated) return "terminal quests cannot continue agent sessions";
  return budgetReason(d, questId);
}

export interface ContinuationInput {
  stepId: string;
  text: string;
  apply: boolean;
  onInterrupt?: (cancel: (reason: string) => void) => () => void;
}

export class ContinuationBusy extends Error {}

export function pendingConversations(store: Store, questId: string): boolean {
  const pending = store.stepState.mark(questId, "@quest", "chat.pending");
  return typeof pending === "number" && pending > 0;
}

function continuationHold(d: EngineDeps, questId: string, agentId: string): () => void {
  const agent = mustAgent(d, agentId);
  const hold = enterQuest(d.store, d.config, questId, Date.now());
  if (hold === undefined) throw new ContinuationBusy("quest concurrency is exhausted");
  const named = enterNamed({
    store: d.store,
    holder: `${questId}:@conversation`,
    now: Date.now(),
    agent: agent.id,
    runtime: agent.runtime,
    limits: d.config.limits.semaphores,
    ...(agent.model === undefined ? {} : { model: agent.model }),
  });
  if ("blocked" in named) {
    leave(d.store, hold);
    throw new ContinuationBusy(`concurrency exhausted: ${named.blocked}`);
  }
  hold.tokens.push(...named.hold.tokens);
  const stop = keepHolds(d.store, hold);
  return () => {
    stop();
    leave(d.store, hold);
  };
}

export async function continueAgent(d: EngineDeps, questId: string, input: ContinuationInput) {
  const conversation = agentConversation(d, questId, input.stepId);
  if (conversation?.sessionId === undefined) throw new Error("step has no recorded agent session");
  const quest = d.store.quests.must(questId);
  if (quest.terminated) throw new Error("quest is stopped");
  const problem = budgetReason(d, questId);
  if (problem !== null) throw new Error(problem);
  const release = continuationHold(d, questId, conversation.agent);
  const owner = `@conversation:${input.stepId}`;
  const run = d.runs.begin(questId, owner);
  const paused = quest.wait_since !== null;
  d.life.resumeClock(questId);
  const started = d.store.quests.must(questId).started_at ?? Date.now();
  const remaining = Math.max(0, limitsOf(d, questId).maxMinutes * 60000 - (Date.now() - started));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let off: (() => void) | undefined;
  try {
    const { sessionId, outputSchema, ...binding } = conversation;
    const work = runAgent(
      { d, questId, stepId: input.stepId, run, sessionId },
      { ...binding, prompt: input.text, ...(input.apply && outputSchema !== undefined ? { outputSchema } : {}) },
    );
    const timeout = new Promise<never>((_, reject) => {
      const cancel = (reason: string): void => {
        d.runs.cancel(run);
        abortSession(runtimeScope(d), sessionId).catch((error: unknown) => {
          d.life.event(questId, "runtime.abort", error instanceof Error ? error.message : String(error));
        });
        reject(new Error(reason));
      };
      timer = setTimeout(() => cancel("quest time limit reached"), remaining);
      off = input.onInterrupt?.(cancel);
    });
    const result = await Promise.race([work, timeout]);
    if (d.store.quests.must(questId).terminated) throw new Error("quest is stopped");
    if (input.apply && outputSchema !== undefined) {
      if (result.output === undefined) throw new Error("agent did not return structured outputs");
      result.output = jsonSchema(outputSchema).parse(result.output);
    }
    return result;
  } finally {
    clearTimeout(timer);
    off?.();
    if (paused) d.life.pauseClock(questId);
    d.runs.release(questId, run);
    release();
  }
}
