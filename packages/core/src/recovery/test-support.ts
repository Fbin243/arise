import { parseConfig } from "../config.js";
import { Dispatcher } from "../dispatcher.js";
import { makeFakePorts, type FakeRuntime } from "../__tests__/fakes.js";
import { Lifecycle } from "../lifecycle.js";
import { QuestExecutor } from "../quest-executor.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import type { StepState } from "../fsm/types.js";
import { Store } from "../store/index.js";
import type { StepStatus } from "../store/schema.js";
import { BOTS, tree } from "../test-support.js";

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

export type { FakeRuntime };

export interface Setup {
  pipelineYaml: string;
  config?: string;
  opts?: Parameters<typeof makeFakePorts>[0];
  bots?: Record<string, string>;
}

export function setup(s: Setup) {
  const home = tree({ ...BOTS, ...s.bots, "pipelines/p.yaml": s.pipelineYaml });
  const registries = loadRegistries(standardLayers(home, null));
  const store = new Store();
  const life = new Lifecycle(store);
  const fake = makeFakePorts(s.opts);
  const pipeline = new QuestExecutor({
    store,
    life,
    ports: fake.ports,
    channelSet: fake.channels,
    config: parseConfig(s.config ?? ""),
    stopFileExists: () => false,
    registries,
    runtimeRegistry: fake.runtimeRegistry,
    random: () => 0.5,
    watchdogTickMs: 10,
  });
  const dispatcher = new Dispatcher(store, life, pipeline, { maxConcurrent: 2 });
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
  return { store, life, fake, pipeline, dispatcher, questId, status, kinds, runtime, restart, reopen, seed };
}

export const BUILD =
  "steps:\n  - { id: build, kind: agent, bot: worker, prompt: build }\n  - { id: check, kind: shell, needs: [build], with: { run: check } }\n";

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
