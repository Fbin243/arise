import {
  type Bot,
  type Mcp,
  type PipelineDef,
  type RegistryKind,
  type Skill,
  type Tool,
  type CronJob,
  type Webhook,
  KindRegistry,
  bindingIds,
  parseSchedule,
  nextRuns,
  renderSystem,
  resolveBinding,
  validateCron,
  validatePipeline,
  validateWebhook,
} from "@arise/core";
import type { Engine, RepoRuntime } from "./engine.js";
import { probeMcp } from "./mcp-probe.js";
import { HttpError, entriesOf, snapshot, problemsFor } from "./registry-store.js";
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

function untilEvents(s: PipelineDef["steps"][number]): string[] {
  const u = s.until;
  if (u === undefined) return [];
  return (Array.isArray(u) ? u : [u]).map((x) => x.event);
}

export function pipelineGraph(p: PipelineDef) {
  const nodes = p.steps.map((s) => ({ id: s.id, kind: s.kind, stage: s.stage ?? s.id, bot: s.bot ?? null, waits: untilEvents(s) }));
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
  const kinds = new KindRegistry(repo?.set ?? engine.baseSet).sets();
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
    case "pipelines": {
      const p = e.value as PipelineDef;
      const all = validatePipeline(p, snap.registries, kinds);
      return { ok: all.length === 0, problems: all, ...pipelineGraph(p) };
    }
    case "cron": {
      const c = e.value as CronJob;
      const all = validateCron(c, snap.registries, kinds);
      const parsed = c.schedule === undefined ? undefined : parseSchedule(c.schedule, c.timezone);
      return { ok: all.length === 0, problems: all, nextRuns: parsed?.ok ? nextRuns(parsed.schedule, 5, Date.now()) : [] };
    }
    case "webhooks": {
      const w = e.value as Webhook;
      const all = validateWebhook(w, snap.registries, kinds);
      return { ok: all.length === 0, problems: all };
    }
  }
}
