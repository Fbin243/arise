import type { AgentBinding, AgentRunResult, AgentRuntime } from "@arise/sdk/ports";
import { messageOf } from "../fsm/errors.js";
import { classifyStepError } from "../recovery/classify.js";
import type { Agent } from "../registry/schemas/agent.js";
import { collectAgentRun, startRequestOf } from "../runtime/collect.js";
import type { EngineDeps } from "./deps.js";
import { agentCall, aroundAgent } from "./agent-links.js";
import { questDir } from "./quest-dir.js";
import { type StepRun, StepCancelled } from "./step-runs.js";
import { AgentResultError } from "../runtime/result.js";
import { recordAgentCost } from "./cost-recorder.js";

export interface AgentJob {
  questId: string;
  stepId: string;
  prompt: string;
  sessionId: string | undefined;
  binding: AgentBinding;
  run: StepRun;
  checkpoint: string | undefined;
  outputSchema?: Record<string, unknown>;
  onSession?: (sessionId: string) => void;
}

export interface Attempted {
  res: AgentRunResult;
  used: string;
}

function runtimeOf(d: EngineDeps, id: string): AgentRuntime {
  return d.runtimeRegistry.must(id);
}

export function resolveRuntimeOptions(agent: {
  runtime: string;
  runtimeOptions: Record<string, unknown>;
}): Record<string, unknown> | undefined {
  const value = agent.runtimeOptions[agent.runtime];
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function isAutonomous(d: EngineDeps, questId: string): boolean {
  const route = d.store.facts.get(questId, "route.with");
  return typeof route === "object" && route !== null && (route as Record<string, unknown>)["mode"] === "autonomous";
}

export function withoutQuestions(options: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  const tools = options?.["tools"];
  if (typeof tools !== "object" || tools === null || (tools as Record<string, unknown>)["question"] !== true) return options;
  return { ...options, tools: { ...tools, question: false } };
}

function track(d: EngineDeps, agent: Agent, job: AgentJob, id: string): void {
  job.run.sessions.add(id);
  d.store.agentSessions.bind(id, agent.runtime, job.questId);
  job.onSession?.(id);
}

interface ModelRun {
  runtime: AgentRuntime;
  model: string;
  directory: string;
  options: Record<string, unknown> | undefined;
  fallback: boolean;
}

function runOnModel(d: EngineDeps, agent: Agent, job: AgentJob, m: ModelRun): Promise<AgentRunResult> {
  const runId = `${job.questId}:${job.stepId}:${crypto.randomUUID()}`;
  const args = {
    questId: job.questId,
    directory: m.directory,
    agent: agent.id,
    model: m.model,
    prompt: job.prompt,
    binding: job.binding,
    step: job.stepId,
    ...(job.sessionId === undefined ? {} : { sessionId: job.sessionId }),
    ...(job.outputSchema === undefined ? {} : { outputSchema: job.outputSchema }),
    ...(m.options === undefined ? {} : { runtimeOptions: m.options }),
    onSession: (id: string) => track(d, agent, job, id),
    ...(m.fallback ? { fallback: true } : {}),
  };
  const { telemetry } = d;
  return telemetry.scoped(
    "agent.run",
    {
      bindings: { run_id: runId },
      attributes: {
        "agent.id": agent.id,
        "agent.model": m.model,
        "agent.runtime": agent.runtime,
        "agent.run_id": runId,
        "quest.id": job.questId,
      },
    },
    async (span) => {
      telemetry.log.info({ agent: agent.id, model: m.model, runtime: agent.runtime }, "agent run started");
      const res = await collectAgentRun(m.runtime, startRequestOf(args, runId));
      span.set("agent.cost_usd", res.costUsd);
      span.set("agent.tokens", res.tokens);
      telemetry.log.info({ agent: agent.id, model: m.model, cost_usd: res.costUsd, tokens: res.tokens }, "agent run finished");
      return res;
    },
  );
}

export async function attemptModels(d: EngineDeps, agent: Agent, job: AgentJob): Promise<Attempted> {
  if (agent.model === undefined) throw new Error(`agent ${agent.id} needs a model: set model in config.yaml`);
  const models = [agent.model, ...agent.fallbackModels];
  const directory = questDir(d, job.questId);
  const call = agentCall(agent, { ...job, directory });
  const runtime = runtimeOf(d, agent.runtime);
  const configured = resolveRuntimeOptions(agent);
  const options = isAutonomous(d, job.questId) ? withoutQuestions(configured) : configured;
  for (const [i, model] of models.entries()) {
    try {
      const res = await aroundAgent(d, call, () => runOnModel(d, agent, job, { runtime, model, directory, options, fallback: i > 0 }));
      track(d, agent, job, res.sessionId);
      return { res, used: model };
    } catch (e) {
      if (e instanceof AgentResultError) {
        recordAgentCost(d, job.questId, job.stepId, { agent: agent.id, result: { res: e.result, used: model } });
        throw e;
      }
      if (job.run.cancelled) throw new StepCancelled(job.run.owner);
      const next = models[i + 1];
      if (next === undefined || classifyStepError(messageOf(e)).kind !== "quota") throw e;
      d.life.event(job.questId, "fallback", `${model} unavailable (${messageOf(e).slice(0, 200)}); trying ${next}`);
    }
  }
  throw new Error(`agent ${agent.id} produced no result`);
}
