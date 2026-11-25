import type { ConfigRuntime, QuestRuntime, RepoRuntime } from "./config-runtime.js";
import type { Kernel } from "./kernel.js";
import { needsRepo, validatePipeline } from "@arise/core";
import { fallbackValue } from "@arise/sdk/ports";

export interface QuestOptions {
  pipeline: string;
  facts?: Record<string, unknown>;
  labels?: Record<string, string>;
  parent?: string;
  link?: string;
}

interface StartScope {
  kernel: Kernel;
  config: Pick<ConfigRuntime, "repoByRef" | "base">;
}

export interface PreparedStart {
  runtime: QuestRuntime;
  repo: RepoRuntime | undefined;
  pipeline: string;
}

export function prepareStart(config: Pick<ConfigRuntime, "repoByRef" | "base">, repoRef: string | null, pipeline: string): PreparedStart {
  const repo: RepoRuntime | undefined = repoRef === null ? undefined : config.repoByRef(repoRef);
  const runtime = repo ?? config.base;
  const def = runtime.pipeline.registries.pipelines.get(pipeline);
  if (!def?.enabled) throw new Error(`unknown or disabled pipeline ${pipeline}`);
  const problems = validatePipeline(def.value, runtime.pipeline.registries, runtime.pipeline.actions.sets());
  if (problems.length > 0) throw new Error(`pipeline ${pipeline} is invalid:\n${problems.map((p) => `- ${p}`).join("\n")}`);
  if (repo === undefined && needsRepo(runtime.pipeline.actions, def.value)) {
    throw new Error(`pipeline ${pipeline} needs a repository; start it with a repo`);
  }
  return { runtime, repo, pipeline: def.id };
}

export function questExtras(opts: Omit<QuestOptions, "pipeline">) {
  return {
    ...(opts.facts === undefined ? {} : { facts: opts.facts }),
    ...(opts.labels === undefined ? {} : { labels: opts.labels }),
    ...(opts.parent === undefined ? {} : { parent: opts.parent }),
    ...(opts.link === undefined ? {} : { link: opts.link }),
  };
}

export async function finishStart(kernel: Kernel, prepared: PreparedStart, id: string, prompt: string): Promise<void> {
  const { namer } = kernel.options;
  const slug =
    namer === undefined
      ? null
      : await fallbackValue(namer(prompt), null, (message) => {
          kernel.life.event(id, "namer", message);
        });
  if (slug) kernel.life.rename(id, slug);
  prepared.runtime.dispatcher.enqueue(id);
}

export async function startQuest(scope: StartScope, repoRef: string | null, prompt: string, opts: QuestOptions): Promise<string> {
  const prepared = prepareStart(scope.config, repoRef, opts.pipeline);
  const id = scope.kernel.life.createQuest(prepared.repo?.id ?? null, prompt, prepared.pipeline, questExtras(opts));
  await finishStart(scope.kernel, prepared, id, prompt);
  return id;
}
