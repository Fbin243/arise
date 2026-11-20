import { type ActionRegistry, type ExecResult, type JobSpec, invokeThen, recordOf, renderString } from "@arise/core";
import type { ActionResult, Capability, QuestView, StepContext } from "@arise/sdk/plugin";
import type { ShellCommand } from "@arise/sdk/ports";
import { agentCap, channelsCap, eventsCap, humanCap, kernelCap, pipelinesCap, repoCap, runThenScript } from "./then-caps.js";
import type { ThenBag, ThenRun } from "./then-caps.js";
import { deliver } from "./deliver.js";
import type { Engine } from "./engine.js";

export type { ThenRun } from "./then-caps.js";

function renderValue(value: unknown, render: (template: string) => string): unknown {
  if (typeof value === "string") return render(value);
  if (Array.isArray(value)) return value.map((item) => renderValue(item, render));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, renderValue(item, render)]));
  }
  return value;
}

function prepare(uses: string, options: Record<string, unknown>, render: (template: string) => string): Record<string, unknown> {
  const rendered = recordOf(renderValue(options, render));
  if (uses !== "event.emit") return rendered;
  const mapped = recordOf(rendered["payloadMap"]);
  const payload = Object.keys(mapped).length === 0 ? recordOf(rendered["payload"]) : mapped;
  return { ...rendered, payload };
}

function questView(run: ThenRun): QuestView {
  return {
    id: run.source,
    repoId: run.repo?.id ?? "",
    repoPath: run.repo?.path ?? "",
    title: run.title,
    prompt: "",
    branch: null,
    worktree: run.repo?.path ?? run.engine.home ?? process.cwd(),
    pipeline: "",
    sessionId: null,
    stage: "",
    fixLoops: 0,
    needsHuman: false,
  };
}

function contextOf(run: ThenRun, bag: ThenBag): StepContext {
  const entry = run.actions.must(run.uses);
  const requires = new Set(entry.def.requires.map((cap) => cap.id));
  const facts: Record<string, unknown> = {};
  const render = run.render ?? ((template: string) => renderString(template, run.vars));
  const options = prepare(run.uses, run.options, render);
  const factories: Record<string, () => unknown> = {
    agents: () => agentCap(run, options),
    events: () => eventsCap(run, bag),
    channels: () => channelsCap(run, bag),
    pipelines: () => pipelinesCap(run),
    scripts: () => ({ run: (call: Parameters<typeof runThenScript>[2]) => runThenScript(run, bag, call) }),
    facts: () => ({
      set: (key: string, value: unknown) => {
        facts[key] = value;
      },
      remove: (key: string) => {
        delete facts[key];
      },
    }),
    env: () => ({ get: (name: string) => run.engine.env(name) }),
    kernel: () => kernelCap(run, render),
    repo: () => repoCap(run),
    human: () => humanCap(),
    shell: () => ({
      run: (commands: ShellCommand[]) => run.engine.ports.shell.run(run.repo?.path ?? run.engine.home ?? process.cwd(), commands),
    }),
  };
  return {
    with: options,
    config: entry.config,
    quest: questView(run),
    step: { id: run.title, stage: run.title, rules: { fail: false, revise: false, timeout: false } },
    input: undefined,
    entering: true,
    facts: { get: (key) => facts[key], all: () => facts },
    steps: {},
    signal: new AbortController().signal,
    use: <I>(cap: Capability<I>): I => {
      if (!requires.has(cap.id)) throw new Error(`action ${entry.def.id} uses capability ${cap.id} without listing it in requires`);
      const make = factories[cap.id];
      if (make === undefined) throw new Error(`action ${entry.def.id}: ${cap.id} is unavailable from then`);
      return make() as I;
    },
  };
}

export async function runThen(run: ThenRun): Promise<ActionResult & { events: number }> {
  if (run.uses === "wait" || run.uses === "approval") throw new Error(`action ${run.uses} is unavailable from then`);
  const bag = { events: 0, lines: [] as string[] };
  const result = await invokeThen(run.actions, run.uses, contextOf(run, bag));
  if (run.deliver.length > 0 && result.detail.trim() !== "" && run.uses === "agent") {
    bag.lines.push(
      ...(await deliver(run.engine, run.deliver, {
        area: run.area,
        source: run.title,
        title: run.title,
        text: result.detail,
        ...(run.repo === undefined ? {} : { repoId: run.repo.id }),
      })),
    );
  }
  return {
    ...result,
    detail: [result.detail, ...bag.lines].filter((l) => l.trim() !== "").join("\n"),
    events: bag.events,
  };
}

export async function runThenExec(run: ThenRun): Promise<ExecResult> {
  const result = await runThen(run);
  if (result.kind === "fail" || result.kind === "halt") throw new Error(result.detail);
  if (run.uses === "pipeline.start") {
    const id = typeof result.outputs?.["questId"] === "string" ? result.outputs["questId"] : result.detail;
    const quest = run.engine.store.quests.get(id);
    const repo = (quest?.repo_id === undefined || quest.repo_id === null ? run.repo : run.engine.repos.get(quest.repo_id)) ?? run.repo;
    return { detail: `quest ${id.slice(0, 8)} started on ${repo?.name ?? ""}`, events: 0 };
  }
  if (run.uses === "script" && result.detail === "") return { detail: "silent", events: result.events };
  return { detail: result.detail || result.kind, events: result.events };
}

export function actionsOf(engine: Engine, repoId: string | undefined): ActionRegistry {
  if (repoId !== undefined) return engine.repos.get(repoId)?.pipeline.engineDeps.actions ?? engine.baseActions;
  return engine.baseActions;
}

export function thenFromJob(engine: Engine, job: JobSpec, at: number, trigger: string): ThenRun {
  const repo = job.repoId === undefined ? undefined : engine.repos.get(job.repoId);
  const iso = new Date(at).toISOString();
  return {
    engine,
    actions: actionsOf(engine, job.repoId),
    uses: job.then.uses,
    options: job.then.with,
    source: `cron:${job.key}`,
    repo,
    vars: { date: iso.slice(0, 10), time: iso, job: job.id, repo: repo?.name ?? "", title: `${job.id} ${iso.slice(0, 10)}` },
    scriptInput: {
      job: { id: job.id, key: job.key, trigger },
      state: engine.cron.scriptState(job.key),
      now: iso,
      repo: repo?.name ?? null,
    },
    deliver: job.deliver,
    area: "cron",
    title: job.id,
    ...(job.path === undefined ? {} : { path: job.path }),
  };
}
