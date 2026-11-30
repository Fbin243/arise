import type { AgentsCap, ChannelsCap, EnvCap, EventsCap, FactsCap, HumanCap, PipelinesCap, ScriptsCap } from "@arise/sdk/plugin";
import { runScript, scriptDirs } from "../script/protocol.js";
import { agentInfo } from "../registry/agents.js";
import { runAgent } from "./agent-run.js";
import { bail, block, needsHuman, notify } from "./human.js";
import type { StepScope } from "./step-scope.js";
import { ConfigError } from "../fsm/errors.js";
import { repoScope } from "../bus.js";

export function agentsCap(s: StepScope): AgentsCap {
  const { d, questId } = s;
  return {
    info: (ref) => agentInfo(d.agents, ref),
    run: (request) => runAgent({ d, questId, stepId: s.step.id, run: s.run }, request),
  };
}

export function eventsCap(s: StepScope): EventsCap {
  const { d, questId } = s;
  return {
    emit: (name, payload, options) =>
      d.bus.emit(name, payload, {
        source: s.source,
        ...repoScope(d.store.quests.get(questId)?.repo_id),
        ...(options?.key === undefined ? {} : { key: options.key }),
      }) !== undefined,
    record: (kind, detail) => d.life.event(questId, kind, detail),
    since: (names, after) => d.store.events.bus(names, after),
  };
}

export function humanCap(s: StepScope): HumanCap {
  const { d, questId } = s;
  const ask = async (question: string, choices: string[]): Promise<void> => {
    s.run.needsHuman = true;
    d.life.event(questId, "approval_requested", question);
    await notify(d, questId, { kind: "info", text: question, actions: choices });
  };
  return {
    ask,
    approve: (summary) => ask(summary, ["approve", "reject"]),
    block: (reason) => block(d, questId, reason),
    needsHuman: (reason, actions) => needsHuman(d, questId, reason, actions),
    bail: () => bail(d, questId),
    hint: (hint) => d.store.stepState.setHint(questId, hint),
    pauseClock: () => d.life.pauseClock(questId),
    resumeClock: () => d.life.resumeClock(questId),
  };
}

export function channelsCap(s: StepScope): ChannelsCap {
  return { send: (message) => notify(s.d, s.questId, message) };
}

export function factsCap(s: StepScope): FactsCap {
  const { d, questId } = s;
  return {
    set: (key, value) => d.store.facts.set(questId, key, value),
    remove: (key) => d.store.facts.remove(questId, key),
  };
}

export function envCap(s: StepScope): EnvCap {
  return { get: (name) => s.d.env(name) };
}

export function pipelinesCap(s: StepScope): PipelinesCap {
  return {
    start: (request) => {
      if (s.d.startPipeline === undefined) throw new ConfigError("pipeline.start capability is unavailable");
      return s.d.startPipeline({ ...request, parent: s.questId });
    },
    list: () => [...s.d.pipelines.values()].filter((e) => e.enabled).map((e) => ({ id: e.id, description: e.value.description })),
  };
}

export function scriptsCap(s: StepScope): ScriptsCap {
  const { d, questId } = s;
  return {
    run: (call) =>
      runScript(
        d.ports.script,
        { run: call.run, args: call.args, env: call.env, timeoutSec: call.timeoutSec },
        {
          kind: call.kind ?? "step",
          ...(call.protocol === undefined ? {} : { protocol: call.protocol }),
          dirs: scriptDirs(d.pipelines.get(d.store.quests.must(questId).pipeline)?.path, d.home),
          cwd: call.cwd,
          home: d.home,
          key: d.env,
          extraEnv: { ARISE_QUEST_ID: questId, ARISE_STEP_ID: s.step.id },
          signal: s.run.ctl.signal,
        },
        call.input,
      ),
  };
}
