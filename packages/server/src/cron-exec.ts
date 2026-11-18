import {
  type ExecResult,
  type JobSpec,
  QuestOps,
  type RunTrigger,
  eventsOf,
  recordOf,
  renderDeep,
  renderString,
  runProbe,
  runScript,
  scriptDirs,
} from "@arise/core";
import { runAgentTask } from "./agent-task.js";
import { deliver } from "./deliver.js";
import { startQuests } from "./quest-start.js";
import type { Engine, RepoRuntime } from "./engine.js";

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
  const poll = job.action.kind === "poll" ? job.action : undefined;
  if (poll === undefined) throw new Error("temporary jobs poll only");
  if (poll.probe === undefined) {
    await rt.dispatcher.advance(temp.questId);
    return { detail: "step re-run", events: 0 };
  }
  const ops = new QuestOps(rt.pipeline.engineDeps, temp.questId);
  const options = recordOf(renderDeep(poll.with, ops.vars()));
  const d = rt.pipeline.engineDeps;
  const run = await runProbe({ kinds: d.kinds, store: d.store, bus: d.bus, ports: d.ports, env: d.env }, poll.probe, options, {
    questId: temp.questId,
    repoPath: rt.path,
    source: `poll:${temp.questId}:${temp.stepId}`,
  });
  if (run.events.length > 0 && run.emitted === 0) await rt.dispatcher.advance(temp.questId);
  return { detail: `${poll.probe}: ${run.events.length} signals, ${run.emitted} new events`, events: run.emitted };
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

async function runAgentJob(engine: Engine, job: JobSpec, at: number): Promise<ExecResult> {
  const a = job.action;
  if (a.kind !== "agent") throw new Error("not an agent action");
  const rt = repoFor(engine, job, a.repo);
  const res = await runAgentTask(engine, {
    id: `cron:${job.key}`,
    bot: a.bot,
    prompt: renderString(a.prompt, varsOf(job, rt, at)),
    skills: a.skills,
    model: a.model,
    workdir: a.workdir,
    repo: rt,
  });
  const sent = await deliver(engine, job.deliver, { area: "cron", source: job.id, title: job.id, text: res.text, ...repoIdOf(rt) });
  return { detail: [`${res.text.slice(0, 1200)}\n[cost $${res.costUsd.toFixed(3)}]`, ...sent].join("\n"), events: 0 };
}

function repoIdOf(rt: RepoRuntime | undefined): { repoId?: string } {
  return rt === undefined ? {} : { repoId: rt.id };
}

function emitFrom(engine: Engine, job: JobSpec, raw: unknown): { emitted: number; problems: string[] } {
  let emitted = 0;
  const problems: string[] = [];
  for (const ev of eventsOf(raw)) {
    try {
      const done = engine.bus.emit(ev.name, ev.payload, { source: `cron:${job.key}`, ...(ev.key === undefined ? {} : { key: ev.key }) });
      if (done !== undefined) emitted++;
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
  }
  return { emitted, problems };
}

async function runScriptJob(engine: Engine, job: JobSpec, trigger: RunTrigger, at: number): Promise<ExecResult> {
  const a = job.action;
  if (a.kind !== "script") throw new Error("not a script action");
  const rt = repoFor(engine, job, a.repo);
  const vars = varsOf(job, rt, at);
  const out = await runScript(
    engine.ports.script,
    {
      run: a.run,
      args: a.args.map((x) => renderString(x, vars)),
      env: renderDeep(a.env, vars) as Record<string, string>,
      timeoutSec: a.timeoutSec,
    },
    {
      kind: "cron",
      dirs: scriptDirs(job.path, engine.home),
      cwd: rt?.path ?? engine.home ?? process.cwd(),
      home: engine.home,
      key: (name) => process.env[name],
      extraEnv: { ARISE_JOB_ID: job.id },
    },
    {
      job: { id: job.id, key: job.key, trigger },
      state: engine.cron.scriptState(job.key),
      now: new Date(at).toISOString(),
      repo: rt?.name ?? null,
    },
  );
  if (out.kind === "failed") throw new Error(out.detail);
  if (out.kind === "silent") return { detail: "silent", events: 0 };
  const item = { area: "cron" as const, source: job.id, title: job.id, ...repoIdOf(rt) };
  if (out.kind === "text") return { detail: (await deliver(engine, job.deliver, { ...item, text: out.text })).join("\n"), events: 0 };
  const value = out.value;
  if ("state" in value) engine.cron.setScriptState(job.key, value.state === null ? null : recordOf(value.state));
  const { emitted, problems } = emitFrom(engine, job, value.events);
  const text = typeof value.notify === "string" ? value.notify.trim() : "";
  const sent = text === "" ? [] : await deliver(engine, job.deliver, { ...item, text });
  const rejected = problems.length === 0 ? [] : [`events rejected: ${problems.join("; ")}`];
  const starts = await startQuests(engine, `cron:${job.key}`, value.start);
  return { detail: [`events ${emitted}`, ...starts.lines, ...sent, ...rejected].join("\n"), events: emitted };
}

export function createCronExecutor(engine: Engine): (job: JobSpec, trigger: RunTrigger) => Promise<ExecResult> {
  return (job, trigger) => {
    const at = Date.now();
    if (job.temp !== undefined) return runTemp(engine, job, job.temp);
    switch (job.action.kind) {
      case "pipeline":
        return runPipeline(engine, job, at);
      case "agent":
        return runAgentJob(engine, job, at);
      case "script":
        return runScriptJob(engine, job, trigger, at);
      case "poll":
        throw new Error("poll jobs run only for waiting quests");
    }
  };
}
