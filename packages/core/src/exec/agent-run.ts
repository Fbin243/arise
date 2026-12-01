import type { AgentRunOutput, AgentRunRequest } from "@arise/sdk/plugin";
import { ConfigError, PolicyError } from "../fsm/errors.js";
import { agentOf } from "../registry/agents.js";
import type { Agent } from "../registry/schemas/agent.js";
import { resolveBinding } from "./binding.js";
import type { EngineDeps } from "./deps.js";
import { attemptModels } from "./model-fallback.js";
import { type StepRun, StepCancelled } from "./step-runs.js";
import { watchHint } from "./watch-hint.js";
import { applyGuardrails } from "./guardrails.js";
import { afterAgent, agentCall } from "./agent-links.js";
import { questDir } from "./quest-dir.js";
import { conversationSession, rememberConversation } from "./conversation-policy.js";
import { guardBudget } from "./budget-guard.js";
import { recordAgentCost } from "./cost-recorder.js";
import { beginAgentActivity, finishAgentActivity } from "./activity-tap.js";
import { z } from "zod";
import { finalOutput, outputValidator } from "../runtime/result.js";

const RequestSchema = z.strictObject({
  agent: z.string(),
  prompt: z.string(),
  session: z.string().trim().min(1).optional(),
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
}

export function mustAgent(d: EngineDeps, ref: string): Agent {
  const agent = agentOf(d.agents, ref);
  if (!agent) throw new ConfigError(`unknown agent ${ref}`);
  return agent;
}

export async function runAgent(s: AgentScope, req: AgentRunRequest): Promise<AgentRunOutput> {
  const { d, questId, run } = s;
  const agent = mustAgent(d, req.agent);
  guardBudget(d, questId);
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
  let sessionId = conversationSession(d, questId, agent, parsed.session);
  if (sessionId !== undefined) run.sessions.add(sessionId);
  const binding = resolveBinding(d, agent, { skills: parsed.skills ?? [], tools: parsed.tools ?? [], mcps: parsed.mcps ?? [] });
  const hint = watchHint(d.cron, questId);
  const system = hint === "" ? binding.system : [binding.system.trim(), hint].filter((x) => x !== "").join("\n\n");
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await attemptModels(d, agent, {
      questId,
      stepId: s.stepId,
      prompt: parsed.prompt,
      sessionId,
      sessionName: parsed.session,
      binding: { ...binding, system },
      run,
      checkpoint: parsed.checkpoint,
      ...(parsed.outputSchema === undefined ? {} : { outputSchema: parsed.outputSchema }),
    });
    const { res } = result;
    recordAgentCost(d, questId, s.stepId, { agent: agent.id, result });
    if (run.cancelled) throw new StepCancelled(run.owner);
    rememberConversation(d, questId, agent, { name: parsed.session, sessionId: res.sessionId, step: s.stepId });
    if (parsed.session !== undefined) sessionId = res.sessionId;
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
      guardBudget(d, questId);
      continue;
    }
    await afterAgent(d, agentCall(agent, { questId, stepId: s.stepId, directory: questDir(d, questId), checkpoint: parsed.checkpoint }));
    const output = z.strictObject({ text: z.string() }).parse(after.input);
    return finalOutput(output.text, parsed.outputSchema, res.needsInput);
  }
  throw new PolicyError("agent output rejected by guardrails after 3 attempts", false);
}
