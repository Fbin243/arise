import { collectAgentRun, resolveBinding, resolveRuntimeOptions } from "@arise/core";
import type { QuestService, RepoRuntime } from "./quest-service.js";
import type { AgentRunRequest } from "@arise/sdk/plugin";

export interface AgentTask {
  id: string;
  bot: string;
  prompt: string;
  skills: string[];
  model: string | undefined;
  workdir: string | undefined;
  repo: RepoRuntime | undefined;
  request?: AgentRunRequest;
}

export interface AgentTaskResult {
  text: string;
  costUsd: number;
  output?: Record<string, unknown>;
}

export async function runAgentTask(engine: QuestService, task: AgentTask): Promise<AgentTaskResult> {
  if (task.request?.session !== undefined || task.request?.checkpoint !== undefined) {
    throw new Error("named conversations and checkpoints require a quest-bound agent invocation");
  }
  const registries = task.repo?.pipeline.registries ?? engine.config.baseRegistries;
  const bot = [...registries.agents.values()].find((b) => b.enabled && (b.id === task.bot || b.value.aliases.includes(task.bot)));
  if (bot === undefined) throw new Error(`unknown bot ${task.bot}`);
  const model = task.model ?? bot.value.model;
  if (model === undefined) throw new Error(`agent ${bot.id} needs a model: set model in config.yaml`);
  const runtime = engine.agentRuntimes().must(bot.value.runtime);
  const runtimeOptions = resolveRuntimeOptions(bot.value);
  const res = await collectAgentRun(runtime, {
    runId: crypto.randomUUID(),
    questId: task.id,
    directory: task.workdir ?? task.repo?.path ?? engine.home ?? process.cwd(),
    agent: bot.id,
    model,
    prompt: task.prompt,
    ...(runtimeOptions === undefined ? {} : { runtimeOptions }),
    binding: resolveBinding(registries, bot.value, {
      skills: task.skills,
      tools: task.request?.tools ?? [],
      mcps: task.request?.mcps ?? [],
    }),
    ...(task.request?.outputSchema === undefined ? {} : { outputSchema: task.request.outputSchema }),
  });
  if (res.needsInput) throw new Error(`agent ${bot.id} needs input; this invocation cannot resolve an interactive request`);
  return { text: res.text, costUsd: res.costUsd, ...(res.output === undefined ? {} : { output: res.output }) };
}
