import { agentConversation, continuationProblem, ContinuationBusy } from "@arise/core";
import { parsePlanReply } from "@arise/builtins";
import { z } from "zod";
import type { QuestService } from "./quest-service.js";
import { HttpError } from "./registry-store.js";

const TurnSchema = z.object({
  quest: z.string(),
  step: z.string(),
  request: z.string(),
  text: z.string(),
  apply: z.boolean(),
});

const active = new WeakMap<QuestService, Set<string>>();
const JOB = "quest.step.chat";
const APPLY =
  "Apply our discussion now. Re-emit the complete structured outputs for this step, replacing the previous outputs. Do not advance the pipeline.";

function scope(engine: QuestService, quest: string) {
  if (engine.store.quests.get(quest) === undefined) throw new HttpError(404, "quest not found");
  return engine.config.runtimeOf(quest).pipeline;
}

function waiting(engine: QuestService, quest: string): boolean {
  return engine.store.stepState.list(quest).some((row) => row.state === "waiting" || row.state === "needs_human");
}

export function chatTargets(engine: QuestService, quest: string) {
  const pipeline = scope(engine, quest);
  const canApply = waiting(engine, quest) && continuationProblem(pipeline.engineDeps, quest) === null;
  return pipeline.definition(quest).steps.flatMap((step) => {
    const conversation = agentConversation(pipeline.engineDeps, quest, step.id);
    if (conversation === undefined) return [];
    const structured = conversation.outputSchema !== undefined || pipeline.actions.get(step.uses)?.def.id === "code.plan";
    return [{ step: step.id, agent: conversation.agent, canApply: structured && canApply }];
  });
}

export function chatHistory(engine: QuestService, quest: string, step?: string, before?: number) {
  const targets = chatTargets(engine, quest);
  const target = step ?? targets.at(-1)?.step;
  if (target === undefined) return { step: null, targets, items: [], before: null };
  if (!targets.some((entry) => entry.step === target)) throw new HttpError(422, "step has no agent session");
  const rows = engine.store.questEvents.conversation(quest, target, before);
  const hasMore = rows.length > 50;
  const items = (hasMore ? rows.slice(1) : rows).map((row) => ({
    ...row,
    text: z.object({ text: z.string() }).parse(JSON.parse(row.detail)).text,
  }));
  return { step: target, targets, items, before: hasMore ? (items[0]?.cursor ?? null) : null };
}

export function submitChat(engine: QuestService, quest: string, input: { step?: string | undefined; text: string; apply?: boolean }) {
  if (engine.maintenance.active) throw new HttpError(409, "chat is blocked during maintenance");
  const pipeline = scope(engine, quest);
  const problem = continuationProblem(pipeline.engineDeps, quest);
  if (problem !== null) throw new HttpError(409, problem);
  const history = chatHistory(engine, quest, input.step);
  if (history.step === null) throw new HttpError(422, "step has no agent session");
  const apply = input.apply ?? false;
  if (apply && !history.targets.find((target) => target.step === history.step)?.canApply) {
    throw new HttpError(409, "Apply requires structured outputs and a waiting quest");
  }
  const request = engine.store.id();
  const turn = { quest, step: history.step, request, text: apply ? APPLY : input.text, apply };
  engine.store.withTx(() => {
    const previous = engine.store.stepState.mark(quest, "@quest", "chat.sequence");
    const ts = Math.max(Date.now(), typeof previous === "number" ? previous + 1 : 0);
    engine.store.stepState.setMark(quest, "@quest", "chat.sequence", ts);
    changePending(engine, quest, 1);
    engine.life.event(quest, "chat.user", JSON.stringify(turn));
    engine.worker.enqueue({ kind: JOB, payload: turn, runAt: ts, dedupeKey: `chat:${request}` });
  });
  return { request, step: history.step, state: "queued" as const };
}

function changePending(engine: QuestService, quest: string, delta: number): void {
  const count = engine.store.stepState.mark(quest, "@quest", "chat.pending");
  engine.store.stepState.setMark(quest, "@quest", "chat.pending", Math.max(0, (typeof count === "number" ? count : 0) + delta));
}

function nextTurn(engine: QuestService, quest: string) {
  const cursor = engine.store.stepState.mark(quest, "@quest", "chat.cursor");
  return engine.store.questEvents.nextConversation(quest, typeof cursor === "number" ? cursor : 0);
}

export function bindStepChat(engine: QuestService): void {
  active.set(engine, new Set());
  engine.worker.handle(JOB, async (job) => {
    const turn = TurnSchema.parse(job.payload);
    if (engine.store.questEvents.conversationResult(turn.quest, turn.request)) return;
    const pipeline = scope(engine, turn.quest);
    const session = agentConversation(pipeline.engineDeps, turn.quest, turn.step)?.sessionId;
    const running =
      engine.config.runtimeOf(turn.quest).dispatcher.busy(turn.quest) ||
      pipeline.engineDeps.runs.active(turn.quest).some((run) => run.sessions.has(session ?? ""));
    if (running || active.get(engine)?.has(turn.quest) || nextTurn(engine, turn.quest)?.request !== turn.request) {
      engine.worker.enqueue({ kind: JOB, payload: turn, runAt: Date.now() + 1000, dedupeKey: `chat:${turn.request}` });
      return;
    }
    active.get(engine)?.add(turn.quest);
    try {
      await deliverTurn(engine, turn);
    } catch (error) {
      if (!(error instanceof ContinuationBusy)) throw error;
      engine.worker.enqueue({ kind: JOB, payload: turn, runAt: Date.now() + 1000, dedupeKey: `chat:${turn.request}` });
    } finally {
      active.get(engine)?.delete(turn.quest);
    }
  });
}

async function deliverTurn(engine: QuestService, turn: z.infer<typeof TurnSchema>): Promise<void> {
  try {
    if (turn.apply && !waiting(engine, turn.quest)) throw new Error("quest is no longer waiting");
    const pipeline = scope(engine, turn.quest);
    const result = await pipeline.converse(turn.quest, { stepId: turn.step, text: turn.text, apply: turn.apply });
    engine.store.withTx(() => {
      if (turn.apply && !waiting(engine, turn.quest)) throw new Error("quest is no longer waiting");
      if (turn.apply) applyOutputs(engine, turn, result);
      finishTurn(engine, turn, "chat.reply", result.text);
    });
  } catch (error) {
    if (error instanceof ContinuationBusy) throw error;
    engine.store.withTx(() => finishTurn(engine, turn, "chat.error", error instanceof Error ? error.message : String(error)));
  }
  const quest = engine.store.quests.must(turn.quest);
  if (quest.completed || quest.terminated) await scope(engine, turn.quest).dispose(turn.quest);
  else if (
    engine.store.stepState.mark(turn.quest, "@quest", "chat.pending") === 0 &&
    engine.store.stepState.mark(turn.quest, "@quest", "chat.yielded") === true
  ) {
    engine.store.stepState.setMark(turn.quest, "@quest", "chat.yielded", false);
    engine.config.runtimeOf(turn.quest).dispatcher.continueQuest(turn.quest);
  }
}

function finishTurn(engine: QuestService, turn: z.infer<typeof TurnSchema>, kind: string, text: string): void {
  engine.life.event(turn.quest, kind, JSON.stringify({ request: turn.request, step: turn.step, text, apply: turn.apply }));
  engine.store.stepState.setMark(turn.quest, "@quest", "chat.cursor", nextTurn(engine, turn.quest)?.cursor ?? 0);
  changePending(engine, turn.quest, -1);
}

function applyOutputs(
  engine: QuestService,
  turn: z.infer<typeof TurnSchema>,
  result: { text: string; output?: Record<string, unknown> },
): void {
  const pipeline = scope(engine, turn.quest);
  const step = pipeline.definition(turn.quest).steps.find((entry) => entry.id === turn.step);
  let outputs = result.output;
  if (step !== undefined && pipeline.actions.get(step.uses)?.def.id === "code.plan") {
    const reply = parsePlanReply(result.text);
    if (reply.kind !== "plan") throw new Error("Apply requires a complete plan, not questions or research");
    engine.store.facts.set(turn.quest, "plan.text", reply.body);
    outputs = { text: reply.body };
  }
  if (outputs === undefined) throw new Error("agent did not return structured outputs");
  const attempt = engine.store.steps.attempts(turn.quest, turn.step);
  engine.store.outputs.snapshot(turn.quest, turn.step, attempt, outputs);
  engine.life.event(turn.quest, "chat.applied", JSON.stringify({ request: turn.request, step: turn.step, text: result.text }));
}
