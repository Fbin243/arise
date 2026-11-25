import { existsSync } from "node:fs";
import { basename } from "node:path";
import { type ActionRegistry, type ChildStart, Dispatcher, QuestExecutor, bindWaitWatch } from "@arise/core";
import type { PipelineStart } from "@arise/sdk/plugin";
import { guardrailEntry } from "../packs/guardrails.js";
import type { AutomationService } from "./automation-service.js";
import type { ConfigRuntime, Loaded, QuestRuntime, RepoRuntime, RuntimeFactory } from "./config-runtime.js";
import { cronJobs } from "./cron-jobs.js";
import type { Kernel } from "./kernel.js";
import type { QuestCommands } from "./quest-commands.js";
import type { RequestService } from "./requests.js";

export interface ExecutorScope {
  kernel: Kernel;
  config: ConfigRuntime;
  automation: AutomationService;
  commands: QuestCommands;
  requests: RequestService;
}

function startRepo(config: ConfigRuntime, request: PipelineStart & { pipeline: string }, inherited: string | null): string | null {
  if (request.repo !== undefined) return request.repo;
  if (inherited !== null) return inherited;
  return config.resolveRepo(undefined, request.pipeline)?.id ?? null;
}

function startOptions(request: ChildStart & { pipeline: string }) {
  return {
    pipeline: request.pipeline,
    ...(request.facts === undefined ? {} : { facts: request.facts }),
    ...(request.labels === undefined ? {} : { labels: request.labels }),
    ...(request.parent === undefined ? {} : { parent: request.parent }),
    ...(request.link === undefined ? {} : { link: request.link }),
  };
}

function routedStart(requests: RequestService, request: ChildStart, inherited: string | null): Promise<string> {
  const repo = request.repo ?? inherited ?? undefined;
  return requests.start({
    text: request.prompt,
    source: request.parent === undefined ? "module" : `quest:${request.parent}`,
    ...(repo === undefined ? {} : { repo }),
    ...(request.facts === undefined ? {} : { facts: request.facts }),
    ...(request.labels === undefined ? {} : { labels: request.labels }),
    ...(request.parent === undefined ? {} : { parent: request.parent }),
    ...(request.link === undefined ? {} : { link: request.link }),
  });
}

function executorFor(scope: ExecutorScope, loaded: Loaded, actions: ActionRegistry, repoId: string | null): QuestExecutor {
  const { kernel, config, automation, commands, requests } = scope;
  const { options } = kernel;
  return new QuestExecutor({
    registries: loaded.registries,
    actions,
    bus: kernel.bus,
    watches: bindWaitWatch({ store: kernel.store, watches: automation.watches, worker: kernel.worker }),
    env: (name) => options.env.get(name),
    home: options.home ?? null,
    guardrailFile: (questId, id) => {
      const runtime = config.runtimeOf(questId);
      return guardrailEntry(runtime.packs, config.home, runtime.path, id)?.path;
    },
    store: kernel.store,
    life: kernel.life,
    ports: options.ports,
    config: loaded.config,
    stopFileExists: () => existsSync(options.stopFile),
    useRepo: (target) => config.adoptRepo(target),
    channelSet: kernel.channels,
    triggerCron: (cronId) => {
      const job = cronJobs(config).find((j) => j.id === cronId);
      if (job === undefined) throw new Error(`unknown cron job ${cronId}`);
      automation.cron.trigger(job, "webhook");
    },
    startPipeline: (request) => {
      const { pipeline } = request;
      return pipeline === undefined
        ? routedStart(requests, request, repoId)
        : commands.start(startRepo(config, { ...request, pipeline }, repoId), request.prompt, startOptions({ ...request, pipeline }));
    },
    ...(options.tickMs === undefined ? {} : { watchdogTickMs: options.tickMs }),
    ...(options.random === undefined ? {} : { random: options.random }),
    runtimeRegistry: kernel.runtimes,
    telemetry: kernel.telemetry,
  });
}

export function runtimeFactory(scope: ExecutorScope): RuntimeFactory {
  const { kernel } = scope;
  return {
    base(loaded, actions): QuestRuntime {
      const pipeline = executorFor(scope, loaded, actions, null);
      pipeline.reload(loaded.config, loaded.registries, actions);
      const dispatcher = new Dispatcher(kernel.store, kernel.life, pipeline, {
        maxConcurrent: loaded.config.limits.maxConcurrent,
        repoId: null,
        ledger: kernel.ledger,
      });
      return { path: null, config: loaded.config, pipeline, dispatcher, set: loaded.set, problems: loaded.problems, packs: loaded.packs };
    },
    repo(path, loaded): RepoRuntime {
      const id = kernel.store.repos.add(path, basename(path));
      const pipeline = executorFor(scope, loaded, loaded.actions, id);
      const dispatcher = new Dispatcher(kernel.store, kernel.life, pipeline, {
        maxConcurrent: loaded.config.limits.maxConcurrent,
        repoId: id,
        ledger: kernel.ledger,
      });
      return {
        id,
        path,
        name: basename(path),
        config: loaded.config,
        pipeline,
        dispatcher,
        set: loaded.set,
        problems: loaded.problems,
        packs: loaded.packs,
      };
    },
  };
}
