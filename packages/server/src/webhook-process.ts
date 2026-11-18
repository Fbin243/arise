import {
  type EmittedEvent,
  type Webhook,
  type WebhookAction,
  type WebhookView,
  eventsOf,
  filterMatches,
  mapPayload,
  recordOf,
  renderBraces,
  renderPaths,
  renderPathsDeep,
  runScript,
  scriptDirs,
  scriptFieldsOf,
} from "@arise/core";
import { runAgentTask } from "./agent-task.js";
import { cronJobs } from "./cron-jobs.js";
import { deliver } from "./deliver.js";
import type { Engine, RepoRuntime } from "./engine.js";
import type { Resolved } from "./webhook-router.js";

export interface Outcome {
  status: number;
  body: string;
  outcome: "ok" | "ignored" | "error";
  events: number;
  actions: number;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function emitAll(engine: Engine, webhookId: string, events: EmittedEvent[], errors: string[]): number {
  let n = 0;
  for (const ev of events) {
    try {
      const done = engine.bus.emit(ev.name, ev.payload, { source: `hook:${webhookId}`, ...(ev.key === undefined ? {} : { key: ev.key }) });
      if (done !== undefined) n++;
    } catch (e) {
      errors.push(message(e));
    }
  }
  return n;
}

interface Transformed {
  ignore: string | null;
  view: WebhookView;
  events: EmittedEvent[];
  notify: string;
}

const STRUCTURED = ["payload", "events", "notify", "repo", "ignore"];

async function transform(engine: Engine, r: Resolved, id: string, view: WebhookView, raw: string): Promise<Transformed> {
  const ref = r.entry.value.transform;
  const same: Transformed = { ignore: null, view, events: [], notify: "" };
  if (ref === undefined) return same;
  const out = await runScript(
    engine.ports.script,
    scriptFieldsOf(ref),
    {
      kind: "webhook",
      dirs: scriptDirs(r.entry.path, engine.home),
      cwd: r.repo?.path ?? engine.home ?? process.cwd(),
      home: engine.home,
      key: (name) => process.env[name],
      extraEnv: { ARISE_HOOK_ID: id },
    },
    { webhook: { id }, headers: view.headers, raw, payload: view.payload },
  );
  if (out.kind === "failed") return { ...same, ignore: out.detail };
  if (out.kind === "silent") return { ...same, ignore: "silent" };
  if (out.kind === "text") return { ...same, view: { ...view, payload: { text: out.text } } };
  const v = out.value;
  if (v.ignore === true) return { ...same, ignore: "ignored by script" };
  if (!STRUCTURED.some((k) => k in v)) return { ...same, view: { ...view, payload: v } };
  const payload = "payload" in v ? v.payload : view.payload;
  const repo = typeof v.repo === "string" ? v.repo : view.repo;
  const events = eventsOf(v.events);
  return { ignore: null, view: { ...view, payload, repo }, events, notify: typeof v.notify === "string" ? v.notify : "" };
}

function repoOf(engine: Engine, r: Resolved, view: WebhookView, ref: string | undefined): RepoRuntime | undefined {
  const named = ref === undefined ? view.repo : renderBraces(ref, view);
  if (named !== "") return engine.repoByRef(named);
  return r.repo;
}

async function runAgentAction(
  engine: Engine,
  r: Resolved,
  a: Extract<WebhookAction, { agent: string }>,
  view: WebhookView,
  id: string,
): Promise<void> {
  const def = r.entry.value;
  const template = a.prompt ?? def.prompt ?? "{payload}";
  const res = await runAgentTask(engine, {
    id: `hook:${id}`,
    bot: a.agent,
    prompt: renderBraces(template, view),
    skills: a.skills,
    model: a.model,
    workdir: a.workdir,
    repo: repoOf(engine, r, view, a.repo),
  });
  if (def.deliver.length > 0) await deliver(engine, def.deliver, { area: "hooks", source: id, title: id, text: res.text });
}

async function runAction(engine: Engine, r: Resolved, a: WebhookAction, view: WebhookView, id: string): Promise<number> {
  if ("emit" in a) {
    const payload = Object.keys(a.payloadMap).length === 0 ? recordOf(view.payload) : mapPayload(a.payloadMap, view);
    const key = a.key === undefined ? undefined : renderPaths(a.key, view);
    return engine.bus.emit(a.emit, payload, { source: `hook:${id}`, ...(key === undefined ? {} : { key }) }) === undefined ? 0 : 1;
  }
  if ("pipeline" in a) {
    const target = repoOf(engine, r, view, a.repo)?.id;
    if (target === undefined) throw new Error("pipeline action needs a repo");
    const facts = recordOf(renderPathsDeep(a.facts, view));
    await engine.quest(target, renderBraces(a.prompt, view), { pipeline: a.pipeline, facts });
    return 0;
  }
  if ("agent" in a) {
    await runAgentAction(engine, r, a, view, id);
    return 0;
  }
  const job = cronJobs(engine).find((j) => j.id === a.cron);
  if (job === undefined) throw new Error(`unknown cron job ${a.cron}`);
  engine.cron.trigger(job, "webhook");
  return 0;
}

async function parsed(
  engine: Engine,
  r: Resolved,
  id: string,
  def: Webhook,
  view: WebhookView,
  raw: string,
  secret: string | undefined,
  errors: string[],
) {
  if (def.parser === undefined) return { view, events: 0, stop: false };
  const provider = r.set.provider(def.parser);
  if (provider === undefined) throw new Error(r.set.explain("webhook provider", def.parser));
  try {
    const res = await provider.def.parse(
      { headers: view.headers, raw, secret, payload: view.payload },
      {
        config: provider.ext.config,
        env: (name) => process.env[name],
        repos: () => [...engine.repos.values()].map((x) => ({ id: x.id, path: x.path, name: x.name })),
      },
    );
    const next = { ...view, repo: res.repoPath ?? "" };
    const events = emitAll(engine, id, res.events, errors);
    return { view: next, events, stop: res.repoPath === undefined && def.actions.length === 0 };
  } catch (e) {
    errors.push(message(e));
    return { view, events: 0, stop: false };
  }
}

export async function processDelivery(
  engine: Engine,
  r: Resolved,
  id: string,
  start: WebhookView,
  raw: string,
  secret: string | undefined,
  count = 1,
): Promise<Outcome> {
  const def = r.entry.value;
  const errors: string[] = [];
  const t = await transform(engine, r, id, start, raw);
  if (t.ignore !== null) return { status: 200, body: `ignored: ${t.ignore}`, outcome: "ignored", events: 0, actions: 0 };
  let events = emitAll(engine, id, t.events, errors);
  if (t.notify !== "" && def.deliver.length > 0)
    await deliver(engine, def.deliver, { area: "hooks", source: id, title: id, text: t.notify });
  if (def.deliverOnly) {
    const text = renderBraces(def.prompt ?? "", { ...t.view, payload: withCount(t.view.payload, count) });
    const sent = await deliver(engine, def.deliver, { area: "hooks", source: id, title: id, text });
    return { status: 200, body: sent.join("; "), outcome: sent.some((s) => s.includes("failed")) ? "error" : "ok", events, actions: 0 };
  }
  const p = await parsed(engine, r, id, def, t.view, raw, secret, errors);
  events += p.events;
  if (p.stop) return { status: 202, body: "repo not registered", outcome: "ignored", events, actions: 0 };
  let actions = 0;
  for (const a of def.actions) {
    if (!filterMatches(a.filter, p.view)) continue;
    try {
      events += await runAction(engine, r, a, p.view, id);
      actions++;
    } catch (e) {
      errors.push(message(e));
    }
  }
  const body = errors.length > 0 ? errors.join("; ") : `events ${events}, actions ${actions}`;
  return { status: errors.length > 0 ? 500 : 200, body, outcome: errors.length > 0 ? "error" : "ok", events, actions };
}

function withCount(payload: unknown, count: number): unknown {
  return typeof payload === "object" && payload !== null && !Array.isArray(payload) ? { ...payload, coalesced: count } : payload;
}
