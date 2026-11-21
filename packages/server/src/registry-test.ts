import {
  type Agent as Bot,
  type Mcp,
  type PipelineDef,
  type RegistryKind,
  type Skill,
  type Tool,
  type CronJob,
  type Notifier,
  type Webhook,
  type RuntimeFile,
  ActionRegistry,
  paramEnv,
  resolveParams,
  isTemplate,
  runScript,
  bindingIds,
  parseSchedule,
  nextRuns,
  renderSystem,
  resolveBinding,
  validateCron,
  validatePipeline,
  resolveRun,
  scriptDirs,
  validateWebhook,
  isScriptRef,
} from "@arise/core";
import { existsSync } from "node:fs";
import type { Engine, RepoRuntime } from "./engine.js";
import { runNotifier } from "./notifier-scripts.js";
import { probeMcp } from "./mcp-probe.js";
import { HttpError, entriesOf, snapshot, problemsFor, layersFor } from "./registry-store.js";
import { runTool } from "./tool-run.js";
import { type WatchDef, watchDef } from "./watch-defs.js";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function stringMap(v: unknown): Record<string, string> {
  if (!isRecord(v)) return {};
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "string" ? x : JSON.stringify(x)]));
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function timeoutOf(body: Record<string, unknown>, fallback: number): number {
  const t = body.timeoutMs;
  return typeof t === "number" && t > 0 ? Math.min(t, 60000) : fallback;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function untilEvents(s: PipelineDef["steps"][number]): string[] {
  const u = s.with.until;
  if (u === undefined) return [];
  return (Array.isArray(u) ? u : [u]).flatMap((x: unknown) => (isRecord(x) && typeof x.event === "string" ? [x.event] : []));
}

export function pipelineGraph(p: PipelineDef) {
  const nodes = p.steps.map((s) => ({ id: s.id, kind: s.uses, stage: s.stage ?? s.id, bot: s.with.agent ?? null, waits: untilEvents(s) }));
  const edges: { from: string; to: string; kind: "needs" | "fail" | "changes" | "timeout" }[] = [];
  for (const s of p.steps) {
    for (const n of s.needs) edges.push({ from: n, to: s.id, kind: "needs" });
    if (s.on.fail) edges.push({ from: s.id, to: s.on.fail.goto, kind: "fail" });
    if (s.on.revise) edges.push({ from: s.id, to: s.on.revise.goto, kind: "changes" });
    if (s.on.timeout) edges.push({ from: s.id, to: s.on.timeout.goto, kind: "timeout" });
  }
  return { nodes, edges };
}

function testBot(engine: Engine, repo: RepoRuntime | undefined, bot: Bot, body: Record<string, unknown>) {
  const snap = snapshot(engine, repo);
  const step = { skills: strings(body.skills), tools: strings(body.tools), mcps: strings(body.mcps) };
  const ids = bindingIds(bot, step);
  try {
    const binding = resolveBinding(snap.registries, bot, step);
    const system = renderSystem(binding);
    const prompt = typeof body.prompt === "string" ? body.prompt : "";
    return {
      ok: true,
      bot: bot.id,
      model: bot.model,
      permissions: bot.permissions,
      ...ids,
      system,
      rendered: system === "" ? prompt : `${system}\n\n${prompt}`,
    };
  } catch (e) {
    return { ok: false, bot: bot.id, model: bot.model, permissions: bot.permissions, ...ids, error: errText(e) };
  }
}

function scriptMissing(engine: Engine, path: string, run: string | undefined): string[] {
  if (run === undefined || run === "") return [];
  const resolved = resolveRun(run, scriptDirs(path, engine.home));
  const found = resolved.includes("/") ? existsSync(resolved) : Bun.which(resolved) !== null;
  return found ? [] : [`script "${run}" not found (looked in ${scriptDirs(path, engine.home).join(", ") || "no script dirs"} and PATH)`];
}

async function runWatchProbe(engine: Engine, path: string, w: WatchDef, given: Record<string, string>) {
  const params = resolveParams(w, given);
  if (!params.ok) return { ok: false, problems: [params.error] };
  const out = await runScript(
    engine.ports.script,
    { run: w.run, args: w.args, env: w.env, timeoutSec: w.timeoutSec },
    {
      kind: "watch",
      dirs: scriptDirs(path, engine.home),
      cwd: engine.home ?? process.cwd(),
      home: engine.home,
      key: (name) => process.env[name],
      extraEnv: paramEnv(params.params),
    },
    { watcher: w.id, params: params.params, state: {}, now: new Date().toISOString(), instance: null },
  );
  return { ok: out.kind !== "failed", problems: [], result: out };
}

function scriptOf(value: CronJob | Webhook | Notifier): string | undefined {
  if ("schedule" in value || "params" in value) {
    const call = (value as CronJob).then;
    const run = call.with["run"];
    return call.uses === "script" && typeof run === "string" ? run : undefined;
  }
  if ("run" in value) return value.run;
  const parser = "parser" in value ? value.parser : undefined;
  return parser !== undefined && isScriptRef(parser) ? parser : undefined;
}

export async function testEntry(
  engine: Engine,
  kind: RegistryKind,
  id: string,
  repo: RepoRuntime | undefined,
  body: Record<string, unknown>,
) {
  const snap = snapshot(engine, repo);
  const e = entriesOf(snap.registries, kind).find((x) => x.id === id);
  if (!e) throw new HttpError(404, `unknown ${kind} ${id}`);
  const problems = problemsFor(kind, id, e.path, snap.problems);
  const kinds = new ActionRegistry(repo?.set ?? engine.baseSet, layersFor(engine, repo)).sets();
  switch (kind) {
    case "agents":
      return { ...testBot(engine, repo, e.value as Bot, body), problems };
    case "skills": {
      const s = e.value as Skill;
      return { ok: s.body.trim() !== "", id: s.id, name: s.name ?? s.id, description: s.description, bodyChars: s.body.length, problems };
    }
    case "tools":
      return { ...(await runTool(e.value as Tool, stringMap(body.args), timeoutOf(body, 15000))), problems };
    case "mcps":
      try {
        return { ok: true, tools: await probeMcp(e.value as Mcp, undefined, timeoutOf(body, 10000)), problems };
      } catch (err) {
        return { ok: false, tools: [], error: errText(err), problems };
      }
    case "pipelines": {
      const p = e.value as PipelineDef;
      const all = validatePipeline(p, snap.registries, kinds);
      return { ok: all.length === 0, problems: all, ...pipelineGraph(p) };
    }
    case "cron": {
      const c = e.value as CronJob;
      const all = [...validateCron(c, snap.registries, kinds), ...scriptMissing(engine, e.path, scriptOf(c))];
      const parsed = c.schedule === undefined ? undefined : parseSchedule(c.schedule, c.timezone);
      const def = isTemplate(c) ? watchDef(c) : undefined;
      if (def !== undefined && all.length === 0 && body.run === true) return runWatchProbe(engine, e.path, def, stringMap(body.params));
      return { ok: all.length === 0, problems: all, nextRuns: parsed?.ok ? nextRuns(parsed.schedule, 5, Date.now()) : [] };
    }
    case "webhooks": {
      const w = e.value as Webhook;
      const all = [...validateWebhook(w, snap.registries, kinds), ...scriptMissing(engine, e.path, scriptOf(w))];
      return { ok: all.length === 0, problems: all };
    }
    case "channels":
    case "notifiers": {
      const n = e.value as Notifier;
      const all = scriptMissing(engine, e.path, n.run);
      if (all.length > 0 || body.send !== true) return { ok: all.length === 0, problems: all };
      const failed = await runNotifier(
        engine,
        id,
        { questId: "test", kind: "info", title: "arise test", text: "Test notification from arise" },
        repo?.id,
      );
      return { ok: failed === null, problems: failed === null ? [] : [failed] };
    }
    case "runtimes": {
      const runtime = e.value as RuntimeFile;
      return {
        ok: runtime.command.trim() !== "",
        id: runtime.id,
        command: runtime.command,
        protocol: runtime.protocol,
        capabilities: runtime.capabilities,
        problems,
      };
    }
    case "triggers":
      return { ok: true, id, problems };
    case "watchers":
      return { ok: true, id, problems };
  }
}
