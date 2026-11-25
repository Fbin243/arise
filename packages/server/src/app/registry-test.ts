import {
  type Agent,
  type Registries,
  type RegistryValues,
  type Mcp,
  type PipelineDef,
  type RegistryKind,
  type Skill,
  type Tool,
  type CronJob,
  type Channel,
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
import type { QuestService, RepoRuntime } from "./quest-service.js";
import { runNotifier } from "./notifier-scripts.js";
import { probeMcp } from "../infra/mcp-probe.js";
import { HttpError, entriesOf, snapshot, problemsFor, layersFor } from "./registry-store.js";
import { runTool } from "../infra/tool-run.js";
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
  const t = body["timeoutMs"];
  return typeof t === "number" && t > 0 ? Math.min(t, 60000) : fallback;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function untilEvents(s: PipelineDef["steps"][number]): string[] {
  const u = s.with["until"];
  if (u === undefined) return [];
  return (Array.isArray(u) ? u : [u]).flatMap((x: unknown) => (isRecord(x) && typeof x["event"] === "string" ? [x["event"]] : []));
}

export function pipelineGraph(p: PipelineDef) {
  const nodes = p.steps.map((s) => ({
    id: s.id,
    kind: s.uses,
    stage: s.stage ?? s.id,
    bot: typeof s.with["agent"] === "string" ? s.with["agent"] : null,
    waits: untilEvents(s),
  }));
  const edges: { from: string; to: string; kind: "needs" | "fail" | "revise" | "timeout" }[] = [];
  for (const s of p.steps) {
    for (const n of s.needs) edges.push({ from: n, to: s.id, kind: "needs" });
    if (s.on.fail) edges.push({ from: s.id, to: s.on.fail.goto, kind: "fail" });
    if (s.on.revise) edges.push({ from: s.id, to: s.on.revise.goto, kind: "revise" });
    if (s.on.timeout) edges.push({ from: s.id, to: s.on.timeout.goto, kind: "timeout" });
  }
  return { nodes, edges };
}

export interface AgentTestResult {
  ok: boolean;
  agent: string;
  model: string;
  permissions: Agent["permissions"];
  skills: string[];
  tools: string[];
  mcps: string[];
  system?: string;
  rendered?: string;
  error?: string;
  problems: string[];
}

function previewAgent(
  engine: QuestService,
  repo: RepoRuntime | undefined,
  agent: Agent,
  body: Record<string, unknown>,
): Omit<AgentTestResult, "problems"> {
  const snap = snapshot(engine, repo);
  const step = { skills: strings(body["skills"]), tools: strings(body["tools"]), mcps: strings(body["mcps"]) };
  const ids = bindingIds(agent, step);
  try {
    const binding = resolveBinding(snap.registries, agent, step);
    const system = renderSystem(binding);
    const prompt = typeof body["prompt"] === "string" ? body["prompt"] : "";
    return {
      ok: true,
      agent: agent.id,
      model: agent.model ?? "",
      permissions: agent.permissions,
      ...ids,
      system,
      rendered: system === "" ? prompt : `${system}\n\n${prompt}`,
    };
  } catch (e) {
    return { ok: false, agent: agent.id, model: agent.model ?? "", permissions: agent.permissions, ...ids, error: errText(e) };
  }
}

function scriptMissing(engine: QuestService, path: string, run: string | undefined): string[] {
  if (run === undefined || run === "") return [];
  const resolved = resolveRun(run, scriptDirs(path, engine.home));
  const found = resolved.includes("/") ? existsSync(resolved) : Bun.which(resolved) !== null;
  return found ? [] : [`script "${run}" not found (looked in ${scriptDirs(path, engine.home).join(", ") || "no script dirs"} and PATH)`];
}

async function runWatchProbe(engine: QuestService, path: string, w: WatchDef, given: Record<string, string>): Promise<CronTestResult> {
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
      key: (name) => engine.env(name),
      extraEnv: paramEnv(params.params),
    },
    { watcher: w.id, params: params.params, state: {}, now: new Date().toISOString(), instance: null },
  );
  return { ok: out.kind !== "failed", problems: [], result: out };
}

function scriptOf(value: CronJob | Webhook | Channel): string | undefined {
  if ("schedule" in value || "params" in value) {
    const call = (value as CronJob).then;
    const run = call.with["run"];
    return call.uses === "script" && typeof run === "string" ? run : undefined;
  }
  if ("run" in value) return value.run;
  const parser = "parser" in value ? value.parser : undefined;
  return parser !== undefined && isScriptRef(parser) ? parser : undefined;
}

export interface TestContext<Value> {
  engine: QuestService;
  repo: RepoRuntime | undefined;
  id: string;
  path: string;
  value: Value;
  body: Record<string, unknown>;
  problems: string[];
  registries: Registries;
  kinds: ReturnType<ActionRegistry["sets"]>;
}

export interface TestTarget {
  id: string;
  repo: RepoRuntime | undefined;
  body: Record<string, unknown>;
}

export function testContext<Kind extends RegistryKind>(
  engine: QuestService,
  kind: Kind,
  target: TestTarget,
): TestContext<RegistryValues[Kind]> {
  const { id, repo, body } = target;
  const snap = snapshot(engine, repo);
  const entry = entriesOf(snap.registries, kind).find((x) => x.id === id);
  if (!entry) throw new HttpError(404, `unknown ${kind} ${id}`);
  return {
    engine,
    repo,
    id,
    path: entry.path,
    value: entry.value as RegistryValues[Kind],
    body,
    problems: problemsFor(kind, id, entry.path, snap.problems),
    registries: snap.registries,
    kinds: new ActionRegistry(repo?.set ?? engine.config.baseSet, layersFor(engine, repo)).sets(),
  };
}

export function testAgent(c: TestContext<Agent>): AgentTestResult {
  return { ...previewAgent(c.engine, c.repo, c.value, c.body), problems: c.problems };
}

export function testSkill(c: TestContext<Skill>) {
  const s = c.value;
  return {
    ok: s.body.trim() !== "",
    id: s.id,
    name: s.name ?? s.id,
    description: s.description,
    bodyChars: s.body.length,
    problems: c.problems,
  };
}

export async function testTool(c: TestContext<Tool>) {
  return { ...(await runTool(c.value, stringMap(c.body["args"]), timeoutOf(c.body, 15000), c.engine.secrets)), problems: c.problems };
}

export interface McpTestResult {
  ok: boolean;
  tools: { name: string; description: string }[];
  error?: string;
  problems: string[];
}

export async function testMcp(c: TestContext<Mcp>): Promise<McpTestResult> {
  try {
    return { ok: true, tools: await probeMcp(c.value, c.engine.secrets, timeoutOf(c.body, 10000)), problems: c.problems };
  } catch (err) {
    return { ok: false, tools: [], error: errText(err), problems: c.problems };
  }
}

export function testPipeline(c: TestContext<PipelineDef>) {
  const all = validatePipeline(c.value, c.registries, c.kinds);
  return { ok: all.length === 0, problems: all, ...pipelineGraph(c.value) };
}

export interface CronTestResult {
  ok: boolean;
  problems: string[];
  nextRuns?: number[];
  result?: Awaited<ReturnType<typeof runScript>>;
}

export function testCron(c: TestContext<CronJob>): Promise<CronTestResult> {
  const job = c.value;
  const all = [...validateCron(job, c.registries, c.kinds), ...scriptMissing(c.engine, c.path, scriptOf(job))];
  const parsed = job.schedule === undefined ? undefined : parseSchedule(job.schedule, job.timezone);
  const def = isTemplate(job) ? watchDef(job) : undefined;
  if (def !== undefined && all.length === 0 && c.body["run"] === true)
    return runWatchProbe(c.engine, c.path, def, stringMap(c.body["params"]));
  return Promise.resolve({ ok: all.length === 0, problems: all, nextRuns: parsed?.ok ? nextRuns(parsed.schedule, 5, Date.now()) : [] });
}

export function testWebhookEntry(c: TestContext<Webhook>) {
  const all = [...validateWebhook(c.value, c.registries, c.kinds), ...scriptMissing(c.engine, c.path, scriptOf(c.value))];
  return { ok: all.length === 0, problems: all };
}

export async function testChannel(c: TestContext<Channel>) {
  const all = scriptMissing(c.engine, c.path, c.value.run);
  if (all.length > 0 || c.body["send"] !== true) return { ok: all.length === 0, problems: all };
  const failed = await runNotifier(
    c.engine,
    c.id,
    { questId: "test", kind: "info", title: "arise test", text: "Test notification from arise" },
    c.repo?.id,
  );
  return { ok: failed === null, problems: failed === null ? [] : [failed] };
}

export function testRuntime(c: TestContext<RuntimeFile>) {
  const runtime = c.value;
  return {
    ok: runtime.command.trim() !== "",
    id: runtime.id,
    command: runtime.command,
    protocol: runtime.protocol,
    capabilities: runtime.capabilities,
    problems: c.problems,
  };
}

export function testPlain(c: TestContext<unknown>) {
  return { ok: true, id: c.id, problems: c.problems };
}
