import type { ActionDefinition } from "@arise/sdk/plugin";
import { ActionRegistry } from "../actions/registry.js";
import { parseConfig } from "../config.js";
import { Dispatcher } from "../dispatcher.js";
import { type FlowHost, onChildDone, onQuestCancelled, onQuestStop } from "../exec/flow-jobs.js";
import { JOB_CHILD_DONE, JOB_QUEST_CANCELLED, JOB_QUEST_STOP } from "../jobs/kinds.js";
import { JobWorker } from "../jobs/worker.js";
import { makeFakePorts, type FakeRuntime } from "../__tests__/fakes.js";
import { Lifecycle } from "../lifecycle.js";
import { OutputFiles } from "../output-files.js";
import { QuestExecutor } from "../quest-executor.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import type { StepState } from "../fsm/types.js";
import { Store } from "../store/index.js";
import type { Telemetry } from "../telemetry/telemetry.js";
import type { StepStatus } from "../store/schema.js";
import { AGENTS, tree } from "../test-support.js";

const LEGACY: Record<StepState, StepStatus> = {
  pending: "pending",
  ready: "pending",
  running: "running",
  succeeded: "success",
  failed: "fail",
  retry_wait: "pending",
  paused: "pending",
  waiting: "wait",
  needs_human: "halted",
  skipped: "success",
  cancelled: "halted",
};

export interface Setup {
  pipelineYaml: string;
  config?: string;
  opts?: Parameters<typeof makeFakePorts>[0];
  agents?: Record<string, string>;
  files?: Record<string, string>;
  children?: boolean;
  telemetry?: Telemetry;
  actions?: ActionDefinition[];
}

function customActions(defs: ActionDefinition[]): ActionRegistry {
  const registry = new ActionRegistry();
  for (const def of defs) registry.register(def);
  return registry;
}

export function setup(s: Setup) {
  const home = tree({ ...AGENTS, ...s.agents, ...s.files, "pipelines/p.yaml": s.pipelineYaml });
  const registries = loadRegistries(standardLayers(home, null));
  const store = new Store();
  const life = new Lifecycle(store, new OutputFiles(home));
  const fake = makeFakePorts(s.opts);
  const spawn: { dispatcher?: Dispatcher } = {};
  const pipeline = new QuestExecutor({
    store,
    life,
    ports: fake.ports,
    channelSet: fake.channels,
    config: parseConfig(s.config ?? ""),
    stopFileExists: () => false,
    registries,
    ...(s.actions === undefined ? {} : { actions: customActions(s.actions) }),
    runtimeRegistry: fake.runtimeRegistry,
    ...(s.telemetry === undefined ? {} : { telemetry: s.telemetry }),
    random: () => 0.5,
    watchdogTickMs: 10,
    ...(s.children === true
      ? {
          startPipeline: (request) =>
            Promise.resolve(
              (spawn.dispatcher as Dispatcher).quest(null, request.prompt, request.pipeline ?? "p", {
                ...(request.facts === undefined ? {} : { facts: request.facts }),
                ...(request.labels === undefined ? {} : { labels: request.labels }),
                ...(request.parent === undefined ? {} : { parent: request.parent }),
                ...(request.link === undefined ? {} : { link: request.link }),
              }),
            ),
        }
      : {}),
  });
  const dispatcher = new Dispatcher(store, life, pipeline, { maxConcurrent: s.children === true ? 4 : 2 });
  spawn.dispatcher = dispatcher;
  const stopped: string[] = [];
  const host: FlowHost = {
    store,
    runtimeFor: () => ({ dispatcher, pipeline }),
    stop: (id, reason) => {
      stopped.push(id);
      life.terminate(id, reason);
      pipeline.interrupt(id, reason);
      return Promise.resolve();
    },
  };
  const worker = new JobWorker(
    store,
    {
      [JOB_CHILD_DONE]: (job) => onChildDone(host, job.payload),
      [JOB_QUEST_STOP]: (job) => onQuestStop(host, job.payload),
      [JOB_QUEST_CANCELLED]: (job) => onQuestCancelled(host, job.payload),
    },
    s.telemetry === undefined ? {} : { telemetry: s.telemetry },
  );
  const drain = async (rounds = 6) => {
    for (let n = 0; n < rounds; n++) {
      await dispatcher.idle();
      await worker.tick(Date.now() + 5000);
      await worker.idle();
      await dispatcher.idle();
    }
  };
  const questId = dispatcher.quest(store.repos.add("/repo", "repo"), "do it", "p");
  const status = () => Object.fromEntries(store.steps.list(questId).map((r) => [r.step_id, r.status]));
  const kinds = () => store.questEvents.list(questId).map((e) => e.kind);
  const runtime: FakeRuntime = fake.agent;
  const restart = () => new Dispatcher(store, life, pipeline, { maxConcurrent: 2 });
  const seed = (stepId: string, state: StepState, detail: string | null = null) => {
    store.stepState.setState(questId, stepId, state);
    store.steps.set(questId, stepId, LEGACY[state], detail);
  };
  const reopen = () => store.quests.patch(questId, { completed: 0, needs_human: 0 });
  return { store, life, fake, pipeline, dispatcher, questId, status, kinds, runtime, restart, reopen, seed, drain, worker, stopped };
}

export const BUILD =
  "steps:\n  - id: build\n    uses: agent\n    with:\n      prompt: build\n      agent: worker\n  - id: check\n    needs:\n      - build\n    uses: script\n    with:\n      shell: check\n";

export function hang(runtime: FakeRuntime, hangs: number) {
  let left = hangs;
  const aborted: string[] = [];
  let release: (() => void) | undefined;
  const base = runtime.runAgent.bind(runtime);
  runtime.runAgent = (a) => {
    a.onSession?.("sess-1");
    if (left-- <= 0) return base(a);
    return new Promise((_, reject) => {
      release = () => reject(new Error("interrupted"));
    });
  };
  runtime.abort = async (id) => {
    aborted.push(id);
    release?.();
  };
  return aborted;
}
