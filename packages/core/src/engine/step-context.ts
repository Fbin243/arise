import { type Capability, type QuestView, type StepContext, caps } from "@arise/sdk/plugin";
import type { ActionEntry } from "../actions/registry.js";
import { ConfigError } from "../fsm/errors.js";
import { agentsCap, channelsCap, envCap, eventsCap, factsCap, humanCap, pipelinesCap, scriptsCap } from "./caps-impl.js";
import { kernel, kernelCap } from "./kernel-cap.js";
import { repoCap, shellCap } from "./repo-cap.js";
import type { StepScope } from "./step-scope.js";

type CapFactory = (scope: StepScope) => unknown;

const FACTORIES: Record<string, CapFactory> = {
  [caps.agents.id]: agentsCap,
  [caps.events.id]: eventsCap,
  [caps.human.id]: humanCap,
  [caps.channels.id]: channelsCap,
  [caps.scripts.id]: scriptsCap,
  [caps.repo.id]: repoCap,
  [caps.shell.id]: shellCap,
  [caps.pipelines.id]: pipelinesCap,
  [caps.facts.id]: factsCap,
  [caps.env.id]: envCap,
  [kernel.id]: kernelCap,
};

function questView(s: StepScope): QuestView {
  const { d, questId } = s;
  const q = d.store.quests.must(questId);
  return {
    id: q.id,
    repoId: q.repo_id ?? "",
    repoPath: q.repo_id === null ? "" : d.store.repos.must(q.repo_id).path,
    title: q.title,
    prompt: q.prompt,
    branch: q.branch,
    worktree: q.worktree,
    pipeline: q.pipeline,
    sessionId: q.session_id,
    stage: q.stage,
    fixLoops: q.fix_loops,
    needsHuman: Boolean(q.needs_human),
  };
}

export function stepContext(s: StepScope, entry: ActionEntry): StepContext {
  const { d, questId, step } = s;
  const requires = new Set(entry.def.requires.map((c) => c.id));
  return {
    with: step.with,
    config: entry.config,
    quest: questView(s),
    step: {
      id: step.id,
      stage: step.stage ?? step.id,
      ...(step.timeoutMin === undefined ? {} : { timeoutMin: step.timeoutMin }),
      rules: { fail: step.on.fail !== undefined, revise: step.on.revise !== undefined, timeout: step.on.timeout !== undefined },
    },
    input: s.input,
    entering: s.entering,
    facts: {
      get: (key) => d.store.facts.get(questId, key),
      all: () => d.store.facts.all(questId),
    },
    steps: d.store.outputs.all(questId),
    signal: s.run.ctl.signal,
    use: <I>(cap: Capability<I>): I => {
      if (!requires.has(cap.id)) throw new ConfigError(`action ${entry.def.id} uses capability ${cap.id} without listing it in requires`);
      const make = FACTORIES[cap.id];
      if (make === undefined) throw new ConfigError(`unknown capability ${cap.id}`);
      return make(s) as I;
    },
  };
}
