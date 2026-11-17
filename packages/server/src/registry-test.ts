import {
  type Bot,
  type Mcp,
  type PipelineDef,
  QuestOps,
  type RegistryKind,
  type Skill,
  type Tool,
  type Trigger,
  type Watcher,
  bindingIds,
  prFetcher,
  renderSystem,
  resolveBinding,
  validatePipeline,
  validateTrigger,
} from "@arise/core";
import type { Engine, RepoRuntime } from "./engine.js";
import { probeMcp } from "./mcp-probe.js";
import { HttpError, entriesOf, snapshot, problemsFor } from "./registry-store.js";
import { cronProblem, nextRuns } from "./scheduler.js";
import { runTool } from "./tool-run.js";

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

export function pipelineGraph(p: PipelineDef) {
  const nodes = p.steps.map((s) => ({ id: s.id, kind: s.kind, stage: s.stage ?? s.id, bot: s.bot ?? null, watchers: s.watchers }));
  const edges: { from: string; to: string; kind: "needs" | "fail" | "changes" }[] = [];
  for (const s of p.steps) {
    for (const n of s.needs) edges.push({ from: n, to: s.id, kind: "needs" });
    if (s.on.fail) edges.push({ from: s.id, to: s.on.fail.goto, kind: "fail" });
    if (s.on.changes) edges.push({ from: s.id, to: s.on.changes.goto, kind: "changes" });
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
      access: bot.access,
      ...ids,
      system,
      rendered: system === "" ? prompt : `${system}\n\n${prompt}`,
    };
  } catch (e) {
    return { ok: false, bot: bot.id, model: bot.model, access: bot.access, ...ids, error: errText(e) };
  }
}

async function testWatcher(engine: Engine, w: Watcher, body: Record<string, unknown>) {
  const kind = engine.kinds.watchers.get(w.kind);
  if (!kind) return { ok: false, error: `unknown watcher kind ${w.kind}` };
  const optionProblems = kind.validate(w.with);
  if (optionProblems.length > 0) return { ok: false, problems: optionProblems };
  const questId = typeof body.questId === "string" ? body.questId : "";
  if (questId === "") return { ok: true, kind: kind.id, description: kind.description, polled: false, note: "pass questId to poll once" };
  const rt = engine.runtimeOf(questId);
  const ops = new QuestOps(rt.pipeline.engineDeps, questId);
  try {
    const poll = await kind.poll({ ops, step: undefined, watcher: w, pr: prFetcher(ops) }, w.with);
    return {
      ok: true,
      kind: kind.id,
      polled: true,
      fired: poll.fired,
      failed: poll.failed ?? false,
      detail: poll.detail,
      events: poll.events ?? [],
    };
  } catch (e) {
    return { ok: false, kind: kind.id, polled: true, error: errText(e) };
  }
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
  switch (kind) {
    case "bots":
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
    case "watchers":
      return { ...(await testWatcher(engine, e.value as Watcher, body)), problems };
    case "pipelines": {
      const p = e.value as PipelineDef;
      const all = validatePipeline(p, snap.registries, engine.kinds.sets());
      return { ok: all.length === 0, problems: all, ...pipelineGraph(p) };
    }
    case "triggers": {
      const t = e.value as Trigger;
      const all = validateTrigger(t, snap.registries);
      const cron = t.cron === undefined ? null : cronProblem(t.cron, t.timezone);
      if (cron !== null) all.push(`trigger ${t.id}: bad cron: ${cron}`);
      return { ok: all.length === 0, problems: all, nextRuns: t.kind === "schedule" ? nextRuns(t, 5, Date.now()) : [] };
    }
  }
}
