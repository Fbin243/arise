import { existsSync } from "node:fs";
import { basename } from "node:path";
import { ActionRegistry, DEFAULTS_DIR, Dispatcher, QuestExecutor, standardLayers } from "@arise/core";
import type { AriseConfig, IntegrationSet, Registries } from "@arise/core";
import { cronJobs } from "./cron-jobs.js";
import type { Engine, RepoRuntime } from "./engine.js";

export function repoRuntime(
  engine: Engine,
  path: string,
  loaded: { config: AriseConfig; registries: Registries; set: IntegrationSet; problems: string[] },
): RepoRuntime {
  const { config, registries, set, problems } = loaded;
  const id = engine.store.repos.add(path, basename(path));
  const pipeline = new QuestExecutor({
    registries,
    actions: new ActionRegistry(set, standardLayers(engine.home, path, DEFAULTS_DIR, set.layers())),
    bus: engine.bus,
    polls: engine.cron,
    env: (name) => engine.env(name),
    home: engine.home,
    store: engine.store,
    life: engine.life,
    ports: engine.ports,
    config,
    stopFileExists: () => existsSync(engine.stopFile),
    useRepo: (target) => engine.adoptRepo(target),
    channelSet: engine.channels,
    triggerCron: (cronId) => {
      const job = cronJobs(engine).find((j) => j.id === cronId);
      if (job === undefined) throw new Error(`unknown cron job ${cronId}`);
      engine.cron.trigger(job, "webhook");
    },
    startPipeline: (request) =>
      engine.quest(request.repo ?? id, request.prompt, {
        pipeline: request.pipeline,
        ...(request.facts === undefined ? {} : { facts: request.facts }),
        ...(request.parent === undefined ? {} : { parent: request.parent }),
      }),
    ...(engine.tickMs === undefined ? {} : { watchdogTickMs: engine.tickMs }),
    ...(engine.random === undefined ? {} : { random: engine.random }),
  });
  const dispatcher = new Dispatcher(engine.store, engine.life, pipeline, { maxConcurrent: config.limits.maxConcurrent, repoId: id });
  return { id, path, name: basename(path), config, pipeline, dispatcher, set, problems };
}
