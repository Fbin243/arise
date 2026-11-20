import type { QuestSnapshot, StepContext } from "@arise/sdk";
import type { LoadedIntegration } from "../integrations/set.js";
import { repoIdOf } from "../store/index.js";
import type { QuestOps, RunContext } from "./context.js";

function snapshot(ops: QuestOps): QuestSnapshot {
  const q = ops.quest();
  return {
    id: q.id,
    repoId: repoIdOf(q),
    repoPath: ops.repoPath(),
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

export function sdkContext(ctx: RunContext, ext: LoadedIntegration): StepContext {
  const { ops, step } = ctx;
  const { d } = ops;
  const info = {
    id: step.id,
    stage: step.stage ?? step.id,
    ...(step.bot === undefined ? {} : { bot: step.bot }),
    prompt: step.prompt,
    ...(step.commit === undefined ? {} : { commit: step.commit }),
    skills: step.skills,
    tools: step.tools,
    mcps: step.mcps,
  };
  return {
    quest: () => snapshot(ops),
    step: info,
    options: step.with,
    config: ext.config,
    input: ctx.input,
    entering: ctx.entering,
    ports: d.ports,
    facts: ops.facts(),
    limits: { maxFixLoops: ops.limits().maxFixLoops },
    baseBranch: ops.baseBranch(),
    env: d.env,
    dir: () => ops.dir(),
    repoPath: () => ops.repoPath(),
    render: (template, extra) => ops.render(template, extra),
    bot: (ref) => ops.botInfo(ref),
    pipelines: () => [...d.pipelines.values()].filter((e) => e.enabled).map((e) => ({ id: e.id, description: e.value.description })),
    repos: () => d.store.repos.all(),
    agent: (bot, prompt, opts) => ops.agent(bot, prompt, { ...(opts?.session === undefined ? {} : { session: opts.session }), step }),
    commit: async (message) => d.ports.workspace.commitAll(ops.dir(), await ops.render(message)),
    diff: () => ops.diff(),
    rebaseAndPush: () => ops.rebaseAndPush(),
    block: (reason) => ops.block(reason),
    needsHuman: (reason, actions) => ops.needsHuman(reason, actions),
    bail: () => ops.bail(),
    bumpLoop: (max, exhausted) => ops.bumpLoop(max, exhausted),
    event: (kind, detail) => d.life.event(ops.questId, kind, detail),
    emit: (name, payload, opts) => ops.emit(name, payload, opts, `ext:${ext.id}`),
    notify: (e) => ops.notify(e),
    hint: (hint) => ops.hint(hint),
    pauseClock: () => d.life.pauseClock(ops.questId),
    resumeClock: () => d.life.resumeClock(ops.questId),
  };
}
