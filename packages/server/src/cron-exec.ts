import { type ExecResult, type JobSpec, type RunTrigger, recordOf, renderDeep, runProbe, questVars } from "@arise/core";
import type { Engine } from "./engine.js";
import { runThenExec, thenFromJob } from "./then-run.js";

async function runTemp(engine: Engine, job: JobSpec, temp: { questId: string; stepId: string }): Promise<ExecResult> {
  const q = engine.store.quests.get(temp.questId);
  const rt = engine.runtimeFor(q);
  const status = engine.store.steps.list(temp.questId).find((s) => s.step_id === temp.stepId)?.status;
  if (q === undefined || rt === undefined || q.completed || q.terminated || status !== "wait") {
    engine.cron.drop(temp.questId, temp.stepId);
    return { detail: "step is no longer waiting; poll removed", events: 0 };
  }
  if (job.then.uses !== "poll") throw new Error("temporary jobs poll only");
  const probe = job.then.with["probe"];
  if (typeof probe !== "string") {
    await rt.dispatcher.advance(temp.questId);
    return { detail: "step re-run", events: 0 };
  }
  const options = recordOf(renderDeep(job.then.with["with"], questVars(rt.pipeline.engineDeps, temp.questId)));
  const d = rt.pipeline.engineDeps;
  const run = await runProbe({ actions: d.actions, store: d.store, bus: d.bus, ports: d.ports, env: d.env }, probe, options, {
    questId: temp.questId,
    ...(rt.path === null ? {} : { repoPath: rt.path }),
    source: `poll:${temp.questId}:${temp.stepId}`,
  });
  if (run.events.length > 0 && run.emitted === 0) await rt.dispatcher.advance(temp.questId);
  return { detail: `${probe}: ${run.events.length} signals, ${run.emitted} new events`, events: run.emitted };
}

export function createCronExecutor(engine: Engine): (job: JobSpec, trigger: RunTrigger) => Promise<ExecResult> {
  return (job, trigger) => {
    if (job.temp !== undefined) return runTemp(engine, job, job.temp);
    if (job.then.uses === "poll") throw new Error("poll jobs run only for waiting quests");
    return runThenExec(thenFromJob(engine, job, Date.now(), trigger));
  };
}
