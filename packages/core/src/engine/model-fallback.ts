import type { AgentBinding, AgentRunResult } from "@arise/sdk/ports";
import { messageOf } from "../fsm/errors.js";
import { classifyStepError } from "../recovery/classify.js";
import type { Agent } from "../registry/schemas.js";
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
}

export interface Attempted {
  res: AgentRunResult;
  used: string;
}

export async function attemptModels(d: EngineDeps, agent: Agent, job: AgentJob): Promise<Attempted> {
  const models = [agent.model, ...agent.fallbackModels];
  const directory = questDir(d, job.questId);
  const call = agentCall(agent, { ...job, directory });
  for (const [i, model] of models.entries()) {
    try {
      const res = await aroundAgent(d, call, () =>
        d.ports.runtime.runAgent({
          questId: job.questId,
          directory,
          agent: agent.id,
          model,
          prompt: job.prompt,
          ...(job.sessionId === undefined ? {} : { sessionId: job.sessionId }),
          step: job.stepId,
          binding: job.binding,
          onSession: (id) => job.run.sessions.add(id),
          ...(i === 0 ? {} : { fallback: true }),
        }),
      );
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
