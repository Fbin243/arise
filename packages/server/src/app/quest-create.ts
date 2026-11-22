import type { RepoRuntime, ConfigRuntime } from "./config-runtime.js";
import type { Kernel } from "./kernel.js";
import { needsRepo, recordOf, validatePipeline } from "@arise/core";
import { fallbackValue } from "@arise/sdk/ports";

export interface QuestOptions {
  pipeline?: string;
  facts?: Record<string, unknown>;
  labels?: Record<string, string>;
  parent?: string;
  link?: string;
}

export function questOptionsOf(body: Record<string, unknown>): QuestOptions {
  const facts = recordOf(body["facts"]);
  const labels = Object.fromEntries(Object.entries(recordOf(body["labels"])).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])));
  return {
    ...(Object.keys(facts).length === 0 ? {} : { facts }),
    ...(Object.keys(labels).length === 0 ? {} : { labels }),
  };
}

interface StartScope {
  kernel: Kernel;
  config: Pick<ConfigRuntime, "repoByRef" | "base">;
}

export async function startQuest(scope: StartScope, repoRef: string | null, prompt: string, opts: QuestOptions): Promise<string> {
  const { kernel, config } = scope;
  const rt: RepoRuntime | undefined = repoRef === null ? undefined : config.repoByRef(repoRef);
  const runtime = rt ?? config.base;
  const pipeline = opts.pipeline ?? runtime.config.pipeline;
  if (pipeline === undefined) throw new Error("no pipeline given and no default pipeline configured");
  const def = runtime.pipeline.registries.pipelines.get(pipeline);
  if (!def?.enabled) throw new Error(`unknown or disabled pipeline ${pipeline}`);
  const problems = validatePipeline(def.value, runtime.pipeline.registries, runtime.pipeline.actions.sets());
  if (problems.length > 0) throw new Error(`pipeline ${pipeline} is invalid:\n${problems.map((p) => `- ${p}`).join("\n")}`);
  if (rt === undefined && needsRepo(runtime.pipeline.actions, def.value)) {
    throw new Error(`pipeline ${pipeline} needs a repository; start it with a repo`);
  }
  const id = kernel.life.createQuest(rt?.id ?? null, prompt, pipeline, {
    ...(opts.facts === undefined ? {} : { facts: opts.facts }),
    ...(opts.labels === undefined ? {} : { labels: opts.labels }),
    ...(opts.parent === undefined ? {} : { parent: opts.parent }),
    ...(opts.link === undefined ? {} : { link: opts.link }),
  });
  const { namer } = kernel.options;
  const slug =
    namer === undefined
      ? null
      : await fallbackValue(namer(prompt), null, (message) => {
          kernel.life.event(id, "namer", message);
        });
  if (slug) kernel.life.rename(id, slug);
  runtime.dispatcher.enqueue(id);
  return id;
}
