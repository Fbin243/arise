import type { AgentBinding, AgentRunResult, AgentRuntime } from "@arise/sdk/ports";
import { messageOf } from "../fsm/errors.js";
import { classifyStepError } from "../recovery/classify.js";
import type { Agent } from "../registry/schemas/agent.js";
import { collectAgentRun, startRequestOf } from "../runtime/collect.js";
import type { EngineDeps } from "./deps.js";
import { agentCall, aroundAgent } from "./agent-links.js";
import { questDir } from "./quest-dir.js";
import { type StepRun, StepCancelled } from "./step-runs.js";

export interface AgentJob {
  questId: string;
  stepId: string;
  prompt: string;
  sessionId: string | undefined;
  binding: AgentBinding;
  run: StepRun;
  checkpoint: string | undefined;
  outputSchema?: Record<string, unknown>;
}

export interface Attempted {
  res: AgentRunResult;
  used: string;
}

function runtimeOf(d: EngineDeps, id: string): AgentRuntime {
  return d.runtimeRegistry.must(id);
}

function optionsOf(agent: Agent): Record<string, unknown> | undefined {
  const bag: Record<string, unknown> = agent.runtimeOptions;
  const value = bag[agent.runtime];
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

export async function attemptModels(d: EngineDeps, agent: Agent, job: AgentJob): Promise<Attempted> {
  const models = [agent.model, ...agent.fallbackModels];
  const directory = questDir(d, job.questId);
  const call = agentCall(agent, { ...job, directory });
  const runtime = runtimeOf(d, agent.runtime);
  const options = optionsOf(agent);
  for (const [i, model] of models.entries()) {
    try {
      const res = await aroundAgent(d, call, () => {
        const args = {
          questId: job.questId,
          directory,
          agent: agent.id,
          model,
          prompt: job.prompt,
          binding: job.binding,
          step: job.stepId,
          ...(job.sessionId === undefined ? {} : { sessionId: job.sessionId }),
          ...(job.outputSchema === undefined ? {} : { outputSchema: job.outputSchema }),
          ...(options === undefined ? {} : { runtimeOptions: options }),
          onSession: (id: string) => job.run.sessions.add(id),
          ...(i === 0 ? {} : { fallback: true }),
        };
        const runId = job.sessionId ?? `${job.questId}:${job.stepId}:${model}`;
        return collectAgentRun(runtime, startRequestOf(args, runId));
      });
      job.run.sessions.add(res.sessionId);
      return { res, used: model };
    } catch (e) {
      if (job.run.cancelled) throw new StepCancelled(job.run.owner);
      const next = models[i + 1];
      if (next === undefined || classifyStepError(messageOf(e)).kind !== "quota") throw e;
      d.life.event(job.questId, "fallback", `${model} unavailable (${messageOf(e).slice(0, 200)}); trying ${next}`);
    }
  }
  throw new Error(`agent ${agent.id} produced no result`);
}
