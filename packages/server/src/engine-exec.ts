import { existsSync } from "node:fs";
import { basename } from "node:path";
import { ActionRegistry, DEFAULTS_DIR, Dispatcher, QuestExecutor, bindWaitWatch, standardLayers } from "@arise/core";
import type { AriseConfig, ModuleSet, Registries } from "@arise/core";
import type { PipelineStart } from "@arise/sdk/plugin";
import type { ChildStart } from "@arise/core";
import { cronJobs } from "./cron-jobs.js";
import type { Engine, QuestRuntime, RepoRuntime } from "./engine.js";

interface Loaded {
  config: AriseConfig;
  registries: Registries;
  set: ModuleSet;
  problems: string[];
}

function executorFor(engine: Engine, loaded: Loaded, repoPath: string | null, repoId: string | null): QuestExecutor {
  const { config, registries, set } = loaded;
  const agentRuntimes = engine.agentRuntimes();
  return new QuestExecutor({
    registries,
    actions: new ActionRegistry(set, standardLayers(engine.home, repoPath, DEFAULTS_DIR, set.layers())),
    bus: engine.bus,
    watches: bindWaitWatch({ store: engine.store, watches: engine.watches, worker: engine.worker }),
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
    startPipeline: (request) => engine.quest(startRepo(engine, request, repoId), request.prompt, startOptions(request)),
    ...(engine.tickMs === undefined ? {} : { watchdogTickMs: engine.tickMs }),
    ...(engine.random === undefined ? {} : { random: engine.random }),
    runtimeRegistry: agentRuntimes,
  });
}

function startRepo(engine: Engine, request: PipelineStart, inherited: string | null): string | null {
  if (request.repo !== undefined) return request.repo;
  if (inherited !== null) return inherited;
  return engine.resolveRepo(undefined, request.pipeline)?.id ?? null;
}

function startOptions(request: ChildStart) {
  return {
    pipeline: request.pipeline,
    ...(request.facts === undefined ? {} : { facts: request.facts }),
    ...(request.labels === undefined ? {} : { labels: request.labels }),
    ...(request.parent === undefined ? {} : { parent: request.parent }),
    ...(request.link === undefined ? {} : { link: request.link }),
  };
}

export function repoRuntime(engine: Engine, path: string, loaded: Loaded): RepoRuntime {
  const id = engine.store.repos.add(path, basename(path));
  const pipeline = executorFor(engine, loaded, path, id);
  const dispatcher = new Dispatcher(engine.store, engine.life, pipeline, {
    maxConcurrent: loaded.config.limits.maxConcurrent,
    repoId: id,
    ledger: engine.ledger,
  });
  return { id, path, name: basename(path), config: loaded.config, pipeline, dispatcher, set: loaded.set, problems: loaded.problems };
}

export function baseRuntime(engine: Engine): QuestRuntime {
  const loaded: Loaded = {
    config: engine.baseConfig,
    registries: engine.baseRegistries,
    set: engine.baseSet,
    problems: engine.baseProblems,
  };
  const pipeline = executorFor(engine, loaded, null, null);
  pipeline.reload(engine.baseConfig, engine.baseRegistries, engine.baseActions);
  const dispatcher = new Dispatcher(engine.store, engine.life, pipeline, {
    maxConcurrent: engine.baseConfig.limits.maxConcurrent,
    repoId: null,
    ledger: engine.ledger,
  });
  return { path: null, config: engine.baseConfig, pipeline, dispatcher, set: engine.baseSet, problems: engine.baseProblems };
}
