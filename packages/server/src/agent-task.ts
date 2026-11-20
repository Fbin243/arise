import { collectAgentRun, resolveBinding } from "@arise/core";
import type { Engine, RepoRuntime } from "./engine.js";

export interface AgentTask {
  id: string;
  bot: string;
  prompt: string;
  skills: string[];
  model: string | undefined;
  workdir: string | undefined;
  repo: RepoRuntime | undefined;
}

export interface AgentTaskResult {
  text: string;
  costUsd: number;
}

export async function runAgentTask(engine: Engine, task: AgentTask): Promise<AgentTaskResult> {
  const registries = task.repo?.pipeline.registries ?? engine.baseRegistries;
  const bot = [...registries.agents.values()].find((b) => b.enabled && (b.id === task.bot || b.value.aliases.includes(task.bot)));
  if (bot === undefined) throw new Error(`unknown bot ${task.bot}`);
  const runtime = engine.agentRuntimes().must(bot.value.runtime);
  const res = await collectAgentRun(runtime, {
    runId: task.id,
    questId: task.id,
    directory: task.workdir ?? task.repo?.path ?? engine.home ?? process.cwd(),
    agent: bot.id,
    model: task.model ?? bot.value.model,
    prompt: task.prompt,
    binding: resolveBinding(registries, bot.value, { skills: task.skills, tools: [], mcps: [] }),
  });
  return { text: res.text, costUsd: res.costUsd };
}
