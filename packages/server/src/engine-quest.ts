import { needsRepo, recordOf, validatePipeline } from "@arise/core";
import { fallbackValue } from "@arise/sdk/ports";
import type { Engine } from "./engine.js";

export interface QuestOptions {
  pipeline?: string;
  facts?: Record<string, unknown>;
  labels?: Record<string, string>;
  parent?: string;
  link?: string;
}

export function questOptionsOf(body: Record<string, unknown>): QuestOptions {
  const facts = recordOf(body.facts);
  const labels = Object.fromEntries(Object.entries(recordOf(body.labels)).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])));
  return {
    ...(Object.keys(facts).length === 0 ? {} : { facts }),
    ...(Object.keys(labels).length === 0 ? {} : { labels }),
  };
}

export async function startQuest(engine: Engine, repoRef: string | null, prompt: string, opts: QuestOptions): Promise<string> {
  const rt = repoRef === null ? undefined : engine.repoByRef(repoRef);
  const runtime = rt ?? engine.base;
  const pipeline = opts.pipeline ?? runtime.config.pipeline;
  if (pipeline === undefined) throw new Error("no pipeline given and no default pipeline configured");
  const def = runtime.pipeline.registries.pipelines.get(pipeline);
  if (!def?.enabled) throw new Error(`unknown or disabled pipeline ${pipeline}`);
  const problems = validatePipeline(def.value, runtime.pipeline.registries, runtime.pipeline.actions.sets());
  if (problems.length > 0) throw new Error(`pipeline ${pipeline} is invalid:\n${problems.map((p) => `- ${p}`).join("\n")}`);
  if (rt === undefined && needsRepo(runtime.pipeline.actions, def.value)) {
    throw new Error(`pipeline ${pipeline} needs a repository; start it with a repo`);
  }
  const id = engine.life.createQuest(rt?.id ?? null, prompt, pipeline, {
    ...(opts.facts === undefined ? {} : { facts: opts.facts }),
    ...(opts.labels === undefined ? {} : { labels: opts.labels }),
    ...(opts.parent === undefined ? {} : { parent: opts.parent }),
    ...(opts.link === undefined ? {} : { link: opts.link }),
  });
  const slug =
    engine.namer === undefined
      ? null
      : await fallbackValue(engine.namer(prompt), null, (message) => {
          engine.life.event(id, "namer", message);
        });
  if (slug) engine.life.rename(id, slug);
  runtime.dispatcher.enqueue(id);
  return id;
}
