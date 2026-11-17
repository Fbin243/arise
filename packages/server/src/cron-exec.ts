import { type ExecResult, type JobSpec, QuestOps, type RunTrigger, renderDeep, renderString, resolveBinding, runProbe } from "@arise/core";
import type { Engine, RepoRuntime } from "./engine.js";

function recordOf(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function repoFor(engine: Engine, job: JobSpec, ref: string | undefined): RepoRuntime | undefined {
  if (job.repoId !== undefined) return engine.repos.get(job.repoId);
  const rendered = ref === undefined ? "" : ref.trim();
  return rendered === "" ? undefined : engine.repoByRef(rendered);
}

function varsOf(job: JobSpec, rt: RepoRuntime | undefined, at: number): Record<string, string> {
  const iso = new Date(at).toISOString();
  return { date: iso.slice(0, 10), time: iso, job: job.id, repo: rt?.name ?? "", title: `${job.id} ${iso.slice(0, 10)}` };
}

async function runTemp(engine: Engine, job: JobSpec, temp: { questId: string; stepId: string }): Promise<ExecResult> {
  const q = engine.store.quest(temp.questId);
  const rt = q === undefined ? undefined : engine.repos.get(q.repo_id);
  const status = engine.store.steps(temp.questId).find((s) => s.step_id === temp.stepId)?.status;
  if (q === undefined || rt === undefined || q.completed || q.terminated || status !== "wait") {
    engine.cron.drop(temp.questId, temp.stepId);
    return { detail: "step is no longer waiting; poll removed", events: 0 };
  }
  const probe = job.action.kind === "probe" ? job.action : undefined;
  if (probe === undefined) throw new Error("temporary jobs run probes only");
  const ops = new QuestOps(rt.pipeline.engineDeps, temp.questId);
  const options = recordOf(renderDeep(probe.with, ops.vars()));
  const d = rt.pipeline.engineDeps;
  const run = await runProbe({ kinds: d.kinds, store: d.store, bus: d.bus, ports: d.ports, env: d.env }, probe.probe, options, {
    questId: temp.questId,
    repoPath: rt.path,
    source: `poll:${temp.questId}:${temp.stepId}`,
  });
  return { detail: `${probe.probe}: ${run.events.length} signals, ${run.emitted} new events`, events: run.emitted };
}

async function runPipeline(engine: Engine, job: JobSpec, at: number): Promise<ExecResult> {
  const a = job.action;
  if (a.kind !== "pipeline") throw new Error("not a pipeline action");
  const rt = repoFor(engine, job, a.repo);
  if (rt === undefined) throw new Error("no repository: set action.repo or define the job under a project's .arise/cron");
  const vars = varsOf(job, rt, at);
  const prompt = renderString(a.prompt, vars);
  const id = await engine.quest(rt.id, prompt, { pipeline: a.pipeline, facts: recordOf(renderDeep(a.facts, vars)) });
  return { detail: `quest ${id.slice(0, 8)} started on ${rt.name}`, events: 0 };
}

async function runProbeJob(engine: Engine, job: JobSpec, at: number): Promise<ExecResult> {
  const a = job.action;
  if (a.kind !== "probe") throw new Error("not a probe action");
  const rt = repoFor(engine, job, a.repo);
  const set = rt?.set ?? engine.baseSet;
  const kinds = rt?.pipeline.kinds;
  const options = recordOf(renderDeep(a.with, varsOf(job, rt, at)));
  const d = rt?.pipeline.engineDeps;
  if (kinds === undefined || d === undefined) {
    throw new Error(`${set.explain("probe", a.probe)} (probes need a repository)`);
  }
  const run = await runProbe({ kinds, store: d.store, bus: d.bus, ports: d.ports, env: d.env }, a.probe, options, {
    repoPath: rt?.path,
    source: `cron:${job.key}`,
  });
  return { detail: `${run.events.length} signals, ${run.emitted} new events`, events: run.emitted };
}

async function runAgentJob(engine: Engine, job: JobSpec, at: number): Promise<ExecResult> {
  const a = job.action;
  if (a.kind !== "agent") throw new Error("not an agent action");
  const rt = repoFor(engine, job, a.repo);
  const registries = rt?.pipeline.registries ?? engine.baseRegistries;
  const bot = [...registries.bots.values()].find((b) => b.enabled && (b.id === a.bot || b.value.aliases.includes(a.bot)));
  if (bot === undefined) throw new Error(`unknown bot ${a.bot}`);
  const vars = varsOf(job, rt, at);
  const directory = a.workdir ?? rt?.path ?? engine.home ?? process.cwd();
  const res = await engine.ports.runtime.runAgent({
    questId: `cron:${job.key}`,
    directory,
    agent: bot.id,
    model: bot.value.model,
    prompt: renderString(a.prompt, vars),
    binding: resolveBinding(registries, bot.value, { skills: a.skills, tools: [], mcps: [] }),
  });
  return { detail: `${res.text.slice(0, 1500)}\n[cost $${res.costUsd.toFixed(3)}]`, events: 0 };
}

export function createCronExecutor(engine: Engine): (job: JobSpec, trigger: RunTrigger) => Promise<ExecResult> {
  return (job) => {
    const at = Date.now();
    if (job.temp !== undefined) return runTemp(engine, job, job.temp);
    switch (job.action.kind) {
      case "pipeline":
        return runPipeline(engine, job, at);
      case "probe":
        return runProbeJob(engine, job, at);
      case "agent":
        return runAgentJob(engine, job, at);
    }
  };
}
