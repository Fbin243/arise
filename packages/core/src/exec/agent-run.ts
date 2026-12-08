import type { AgentRunOutput, AgentRunRequest } from "@arise/sdk/plugin";
import { ConfigError, PolicyError } from "../fsm/errors.js";
import { agentOf } from "../registry/agents.js";
import type { Agent } from "../registry/schemas/agent.js";
import { resolveBinding } from "./binding.js";
import type { EngineDeps } from "./deps.js";
import { type AgentJob, type Attempted, attemptModels } from "./model-fallback.js";
import { type AgentTurn, type StepRun, StepCancelled } from "./step-runs.js";
import { watchHint } from "./watch-hint.js";
import { applyGuardrails } from "./guardrails.js";
import { afterAgent, agentCall } from "./agent-links.js";
import { questDir } from "./quest-dir.js";
import { claimConversation, conversationSession, releaseConversation, rememberConversation } from "./conversation-policy.js";
import { guardBudget } from "./budget-guard.js";
import { recordAgentCost } from "./cost-recorder.js";
import { beginAgentActivity, finishAgentActivity } from "./activity-tap.js";
import { z } from "zod";
import { finalOutput, outputValidator } from "../runtime/result.js";

const RequestSchema = z.strictObject({
  agent: z.string(),
  prompt: z.string(),
  session: z.string().optional(),
  checkpoint: z.string().optional(),
  skills: z.array(z.string()).optional(),
  tools: z.array(z.string()).optional(),
  mcps: z.array(z.string()).optional(),
  outputSchema: z.record(z.string(), z.unknown()).optional(),
});

export interface AgentScope {
  d: EngineDeps;
  questId: string;
  stepId: string;
  run: StepRun;
  sessionId?: string;
}

export function mustAgent(d: EngineDeps, ref: string): Agent {
  const agent = agentOf(d.agents, ref);
  if (!agent) throw new ConfigError(`unknown agent ${ref}`);
  return agent;
}

export function steerPrompt(texts: string[]): string {
  return `The user interrupted your previous turn with new instructions. Follow them now, then finish the task:\n${texts.join("\n")}`;
}

async function attemptTurn(d: EngineDeps, agent: Agent, job: AgentJob, turn: AgentTurn): Promise<Attempted | undefined> {
  try {
    return await attemptModels(d, agent, { ...job, sessionId: turn.session });
  } catch (e) {
    if (turn.steers.length === 0 || job.run.cancelled) throw e;
    return undefined;
  }
}

async function talk(s: AgentScope, agent: Agent, first: AgentJob): Promise<Attempted> {
  const { d, questId, run } = s;
  const turn: AgentTurn = { session: first.sessionId, steers: [] };
  const job: AgentJob = {
    ...first,
    onSession: (id) => {
      turn.session = id;
      first.onSession?.(id);
    },
  };
  run.turns.add(turn);
  try {
    for (;;) {
      const result = await attemptTurn(d, agent, job, turn);
      const steers = turn.steers.splice(0);
      if (result !== undefined && steers.length === 0) return result;
      if (run.cancelled) throw new StepCancelled(run.owner);
      if (result !== undefined) {
        recordAgentCost(d, questId, s.stepId, { agent: agent.id, result });
        turn.session = result.res.sessionId;
      }
      d.life.event(questId, "steer", `${s.stepId}: ${steers.join(" | ")}`);
      job.prompt = steerPrompt(steers);
    }
  } finally {
    run.turns.delete(turn);
  }
}

function openConversation(s: AgentScope, agent: Agent, name: string | undefined, held: Set<string>) {
  const { d, questId, run } = s;
  const requested = s.sessionId ?? conversationSession(d, questId, agent, name);
  const sessionId = claimConversation(d, requested);
  if (s.sessionId !== undefined && sessionId === undefined) throw new ConfigError("agent session is busy");
  if (sessionId !== undefined) {
    held.add(sessionId);
    run.sessions.add(sessionId);
  }
  const onSession = (id: string): void => {
    if (id !== sessionId && claimConversation(d, id) !== undefined) held.add(id);
    if (s.sessionId === undefined) rememberConversation(d, questId, agent, { name, sessionId: id });
  };
  return { sessionId, onSession };
}

export async function runAgent(s: AgentScope, req: AgentRunRequest): Promise<AgentRunOutput> {
  const held = new Set<string>();
  try {
    return await converse(s, req, held);
  } finally {
    for (const id of held) releaseConversation(s.d, id);
  }
}

async function converse(s: AgentScope, req: AgentRunRequest, held: Set<string>): Promise<AgentRunOutput> {
  const { d, questId, run } = s;
  const agent = mustAgent(d, req.agent);
  guardBudget(d, questId, s.sessionId !== undefined);
  if (s.sessionId === undefined) d.store.stepState.setMark(questId, s.stepId, "agent.conversation", { ...req });
  const guarded = await applyGuardrails({
    d,
    questId,
    stepId: s.stepId,
    point: "beforeAgent",
    input: { ...req },
    guardrails: agent.guardrails,
  });
  const parsed = RequestSchema.parse(guarded.input);
  outputValidator(parsed.outputSchema);
  if (parsed.agent !== req.agent) throw new ConfigError("guardrails cannot select another agent");
  beginAgentActivity(d, questId);
  const conversation = openConversation(s, agent, req.session, held);
  let sessionId = conversation.sessionId;
  const onSession = (id: string): void => {
    conversation.onSession(id);
    if (s.sessionId === undefined) d.store.stepState.setMark(questId, s.stepId, "agent.conversation", { ...parsed, sessionId: id });
  };
  const binding = resolveBinding(d, agent, { skills: parsed.skills ?? [], tools: parsed.tools ?? [], mcps: parsed.mcps ?? [] });
  const hint = watchHint(d.cron, questId);
  const system = hint === "" ? binding.system : [binding.system.trim(), hint].filter((x) => x !== "").join("\n\n");
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await talk(s, agent, {
      questId,
      stepId: s.stepId,
      prompt: parsed.prompt,
      sessionId,
      binding: { ...binding, system },
      run,
      checkpoint: parsed.checkpoint,
      onSession,
      ...(parsed.outputSchema === undefined ? {} : { outputSchema: parsed.outputSchema }),
    });
    const { res } = result;
    sessionId = res.sessionId;
    recordAgentCost(d, questId, s.stepId, { agent: agent.id, result });
    if (run.cancelled) throw new StepCancelled(run.owner);
    if (s.sessionId === undefined) rememberConversation(d, questId, agent, { name: req.session, sessionId: res.sessionId });
    await finishAgentActivity(d, questId, agent.id, res);
    const after = await applyGuardrails({
      d,
      questId,
      stepId: s.stepId,
      point: "afterAgent",
      input: { text: res.text },
      guardrails: agent.guardrails,
    });
    if (after.retry !== undefined) {
      parsed.prompt = `${req.prompt}\n\nThe previous output was rejected: ${after.retry}`;
      guardBudget(d, questId, s.sessionId !== undefined);
      continue;
    }
    await afterAgent(d, agentCall(agent, { questId, stepId: s.stepId, directory: questDir(d, questId), checkpoint: parsed.checkpoint }));
    const output = z.strictObject({ text: z.string() }).parse(after.input);
    return finalOutput(output.text, parsed.outputSchema, res.needsInput);
  }
  throw new PolicyError("agent output rejected by guardrails after 3 attempts", false);
}
