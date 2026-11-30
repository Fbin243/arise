import {
  type ActionRegistry,
  type WaitScope,
  offerWaitResolution,
  noRepoCap,
  recordOf,
  repoScope,
  runScript,
  scriptDirs,
} from "@arise/core";
import type { AgentRunRequest, RepoCap } from "@arise/sdk/plugin";
import type { NotifyEvent } from "@arise/sdk/ports";
import type { ScriptProtocol } from "@arise/sdk/protocol";
import { runAgentTask } from "./agent-task.js";
import { cronJobs } from "./cron-jobs.js";
import { deliver } from "../infra/deliver.js";
import type { QuestService, RepoRuntime } from "./quest-service.js";
import { startQuests } from "./quest-start.js";

export interface ThenRun {
  engine: QuestService;
  actions: ActionRegistry;
  uses: string;
  options: Record<string, unknown>;
  source: string;
  repo: RepoRuntime | undefined;
  vars: Record<string, string>;
  render?: (template: string) => string;
  view?: Record<string, unknown>;
  scriptInput?: Record<string, unknown>;
  deliver: string[];
  area: "cron" | "hooks";
  title: string;
  path?: string;
  waitScope?: WaitScope;
}

export interface ThenBag {
  events: number;
  lines: string[];
}

function textOf(v: Record<string, unknown>, key: string): string | undefined {
  const value = v[key];
  return typeof value === "string" ? value : undefined;
}

function stringsOf(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

export async function runThenScript(
  run: ThenRun,
  bag: ThenBag,
  call: {
    run: string;
    args: string[];
    env: Record<string, string>;
    timeoutSec: number;
    cwd: string;
    protocol?: ScriptProtocol;
    input: Record<string, unknown>;
  },
) {
  const out = await runScript(
    run.engine.ports.script,
    { run: call.run, args: call.args, env: call.env, timeoutSec: call.timeoutSec },
    {
      kind: run.area === "cron" ? "cron" : "webhook",
      ...(call.protocol === undefined ? {} : { protocol: call.protocol }),
      dirs: scriptDirs(run.path, run.engine.home),
      cwd: call.cwd || run.repo?.path || run.engine.home || process.cwd(),
      home: run.engine.home,
      key: (name) => run.engine.env(name),
      extraEnv: { ARISE_THEN: run.source },
    },
    run.uses === "script" ? (run.scriptInput ?? call.input) : call.input,
  );
  if (run.uses !== "script") return out;
  if (out.kind === "text" && run.deliver.length > 0) {
    bag.lines.push(
      ...(await deliver(run.engine, run.deliver, {
        area: run.area,
        source: run.title,
        title: run.title,
        text: out.text,
        ...(run.repo === undefined ? {} : { repoId: run.repo.id }),
      })),
    );
    return { kind: "silent" as const };
  }
  if (out.kind !== "json") return out;
  const value = out.value;
  if ("state" in value && run.area === "cron") {
    const key = run.source.replace(/^cron:/, "");
    run.engine.automation.cron.setScriptState(key, value["state"] === null ? null : recordOf(value["state"]));
  }
  const starts = await startQuests(run.engine, run.source, value["start"]);
  bag.lines.push(...starts.lines);
  return out;
}

export function agentCap(run: ThenRun, options: Record<string, unknown>) {
  return {
    info: (ref: string) => {
      const registries = run.repo?.pipeline.registries ?? run.engine.config.baseRegistries;
      const hit = [...registries.agents.values()].find((a) => a.enabled && (a.id === ref || a.value.aliases.includes(ref)));
      return hit === undefined
        ? undefined
        : { id: hit.id, name: hit.value.aliases[0], model: hit.value.model, permissions: hit.value.permissions };
    },
    run: async (request: AgentRunRequest) => {
      const res = await runAgentTask(run.engine, {
        id: run.source,
        bot: request.agent,
        prompt: request.prompt,
        skills: request.skills ?? stringsOf(options["skills"]),
        model: textOf(options, "model"),
        workdir: textOf(options, "workdir"),
        repo: run.repo,
        request,
      });
      return { text: res.text, ...(res.output === undefined ? {} : { output: res.output }) };
    },
  };
}

function thenUnavailable(name: string): Error {
  return new Error(`${name} is unavailable from then`);
}

export function eventsCap(run: ThenRun, bag: ThenBag) {
  return {
    emit: (name: string, payload: Record<string, unknown>, extra?: { key?: string }) => {
      const done = run.engine.bus.emit(name, payload, {
        source: run.source,
        ...repoScope(run.repo?.id),
        ...(extra?.key === undefined ? {} : { key: extra.key }),
      });
      if (done !== undefined) bag.events++;
      return done !== undefined;
    },
    record: () => {
      throw thenUnavailable("events.record");
    },
    since: (names: string[], after: number) => run.engine.store.events.bus(names, after),
  };
}

export function channelsCap(run: ThenRun, bag: ThenBag) {
  return {
    send: async (message: Omit<NotifyEvent, "questId">) => {
      const targets = message.deliver ?? run.deliver;
      const event: NotifyEvent = {
        questId: run.source,
        kind: message.kind,
        text: message.text,
        ...(message.title === undefined ? {} : { title: message.title }),
        ...(message.actions === undefined ? {} : { actions: message.actions }),
        ...(targets.length === 0 ? {} : { deliver: targets }),
      };
      await run.engine.channels.deliver(targets, event);
      bag.lines.push(...targets.map((id) => `delivered ${id}`));
    },
  };
}

export function pipelinesCap(run: ThenRun) {
  return {
    list: () =>
      [...(run.repo?.pipeline.registries ?? run.engine.config.baseRegistries).pipelines.values()]
        .filter((e) => e.enabled)
        .map((e) => ({ id: e.id, description: e.value.description })),
    start: (request: {
      pipeline?: string;
      prompt: string;
      repo?: string;
      facts?: Record<string, unknown>;
      labels?: Record<string, string>;
    }) => {
      const repo = request.repo ?? run.repo?.id;
      return run.engine.requests.start({
        text: request.prompt,
        source: run.source,
        ...(request.pipeline === undefined ? {} : { pipeline: request.pipeline }),
        ...(repo === undefined ? {} : { repo }),
        ...(request.facts === undefined ? {} : { facts: request.facts }),
        ...(request.labels === undefined || Object.keys(request.labels).length === 0 ? {} : { labels: request.labels }),
      });
    },
  };
}

export function kernelCap(run: ThenRun, render: (template: string) => string) {
  const unavailable = (name: string) => {
    throw thenUnavailable(name);
  };
  return {
    watches: {
      ensure: () => unavailable("kernel.watches"),
      drop: () => undefined,
      run: () => Promise.reject(thenUnavailable("kernel.watches")),
    },
    waiting: {
      resolve: (outcome: "success" | "fail") => {
        if (run.waitScope === undefined) throw new Error("wait.resolve is only available from an attempt-bound trigger");
        offerWaitResolution(run.engine.store, run.waitScope, outcome);
      },
    },
    loops: {
      bump: () => Promise.reject(thenUnavailable("kernel.loops")),
      maxFixLoops: () => unavailable("kernel.loops"),
    },
    finished: () => false,
    switchRepo: () => Promise.reject(thenUnavailable("repo.switchTo")),
    publish: () => Promise.reject(thenUnavailable("repo.publish")),
    questFields: () => ({}),
    vars: () => run.vars,
    eventVars: () => ({}),
    render: (template: string) => Promise.resolve(render(template)),
    triggerCron: (id: string) => {
      const job = cronJobs(run.engine.config).find((j) => j.id === id);
      if (job === undefined) throw new Error(`unknown cron job ${id}`);
      run.engine.automation.cron.trigger(job, "webhook");
    },
  };
}

export function humanCap() {
  const unavailable = () => Promise.reject(thenUnavailable("human"));
  return {
    ask: unavailable,
    approve: unavailable,
    block: unavailable,
    needsHuman: unavailable,
    bail: () => Promise.resolve(false),
    hint: () => {
      throw thenUnavailable("human");
    },
    pauseClock: () => {
      throw thenUnavailable("human");
    },
    resumeClock: () => {
      throw thenUnavailable("human");
    },
  };
}

export function repoCap(run: ThenRun): RepoCap {
  const { repo } = run;
  if (repo === undefined) return noRepoCap();
  const { path } = repo;
  const ports = run.engine.ports.repo;
  const base = (): string => repo.pipeline.engineDeps.config.workspace.base;
  return {
    available: () => true,
    dir: () => path,
    path: () => path,
    base,
    save: (message) => ports.save(path, message),
    diff: () => ports.diff(path, base()),
    headSha: () => ports.headSha(path),
    ahead: () => ports.ahead(path, base()),
    update: async () => (await ports.update({ dir: path, base: base() })).ok,
    publish: async () => {
      const ref = repo.pipeline.engineDeps.store.quests.get(run.source)?.ref;
      if (ref === null || ref === undefined || ref === "") throw thenUnavailable("repo.publish");
      return (await ports.publish({ dir: path, ref, base: base() })).ok;
    },
  };
}
