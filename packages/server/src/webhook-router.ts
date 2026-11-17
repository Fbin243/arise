import {
  type Entry,
  type Webhook,
  type WebhookAction,
  type WebhookView,
  type EmittedEvent,
  type ExtensionSet,
  filterMatches,
  mapPayload,
  renderPaths,
  renderPathsDeep,
  verifyHmac,
} from "@arise/core";
import { cronJobs } from "./cron-jobs.js";
import type { Engine, RepoRuntime } from "./engine.js";

export interface HookResult {
  status: number;
  body: string;
  outcome: "ok" | "ignored" | "rejected" | "duplicate" | "error" | "unknown";
  events: number;
  actions: number;
}

export interface DeliveryRow {
  id: string;
  webhook_id: string;
  received_at: number;
  status: string;
  detail: string;
  events: number;
  actions: number;
}

function recordOf(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export interface Resolved {
  entry: Entry<Webhook>;
  set: ExtensionSet;
  repo: RepoRuntime | undefined;
}

export function resolveWebhook(engine: Engine, id: string): Resolved | undefined {
  const base = engine.baseRegistries.webhooks.get(id);
  if (base !== undefined) return { entry: base, set: engine.baseSet, repo: undefined };
  for (const rt of engine.repos.values()) {
    const e = rt.pipeline.registries.webhooks.get(id);
    if (e !== undefined && e.source === "project") return { entry: e, set: rt.set, repo: rt };
  }
  return undefined;
}

function record(engine: Engine, webhookId: string, r: HookResult): void {
  engine.store.db
    .prepare("INSERT INTO webhook_deliveries(id, webhook_id, received_at, status, detail, events, actions) VALUES (?,?,?,?,?,?,?)")
    .run(engine.store.id(), webhookId, Date.now(), r.outcome, r.body.slice(0, 500), r.events, r.actions);
}

export function deliveries(engine: Engine, webhookId: string, limit = 50): DeliveryRow[] {
  return engine.store.db
    .prepare("SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY received_at DESC, rowid DESC LIMIT ?")
    .all(webhookId, limit) as DeliveryRow[];
}

async function verified(r: Resolved, headers: Record<string, string>, raw: string, secret: string | undefined): Promise<boolean> {
  const verify = r.entry.value.verify;
  if (verify === undefined) return true;
  if ("kind" in verify) return verifyHmac(secret, raw, headers[verify.header.toLowerCase()], verify.prefix);
  const provider = r.set.provider(verify.provider);
  if (provider?.def.verify === undefined) return false;
  return provider.def.verify({ headers, raw, secret }).catch(() => false);
}

function emitAll(engine: Engine, webhookId: string, events: EmittedEvent[], errors: string[]): number {
  let n = 0;
  for (const ev of events) {
    try {
      if (
        engine.bus.emit(ev.name, ev.payload, { source: `hook:${webhookId}`, ...(ev.key === undefined ? {} : { key: ev.key }) }) !==
        undefined
      )
        n++;
    } catch (e) {
      errors.push(message(e));
    }
  }
  return n;
}

async function runAction(engine: Engine, r: Resolved, a: WebhookAction, view: WebhookView, webhookId: string): Promise<number> {
  if ("emit" in a) {
    const payload = Object.keys(a.payloadMap).length === 0 ? recordOf(view.payload) : mapPayload(a.payloadMap, view);
    const key = a.key === undefined ? undefined : renderPaths(a.key, view);
    return engine.bus.emit(a.emit, payload, { source: `hook:${webhookId}`, ...(key === undefined ? {} : { key }) }) === undefined ? 0 : 1;
  }
  if ("pipeline" in a) {
    const ref = a.repo === undefined ? view.repo : renderPaths(a.repo, view);
    const target = ref === "" ? r.repo?.id : ref;
    if (target === undefined || target === "") throw new Error("pipeline action needs a repo");
    const facts = recordOf(renderPathsDeep(a.facts, view));
    await engine.quest(target, renderPaths(a.prompt, view), { pipeline: a.pipeline, facts });
    return 0;
  }
  const job = cronJobs(engine).find((j) => j.id === a.cron);
  if (job === undefined) throw new Error(`unknown cron job ${a.cron}`);
  engine.cron.trigger(job, "webhook");
  return 0;
}

export async function handleHook(
  engine: Engine,
  id: string,
  headers: Record<string, string>,
  raw: string,
  opts: { skipVerify?: boolean } = {},
): Promise<HookResult> {
  const r = resolveWebhook(engine, id);
  if (r === undefined || !r.entry.enabled) return { status: 404, body: "unknown webhook", outcome: "unknown", events: 0, actions: 0 };
  const result = await deliver(engine, r, id, headers, raw, opts.skipVerify === true);
  record(engine, id, result);
  return result;
}

async function deliver(
  engine: Engine,
  r: Resolved,
  id: string,
  headers: Record<string, string>,
  raw: string,
  skipVerify: boolean,
): Promise<HookResult> {
  const def = r.entry.value;
  const secret = def.secret === undefined ? undefined : process.env[def.secret];
  if (!skipVerify && !(await verified(r, headers, raw, secret)))
    return { status: 401, body: "bad signature", outcome: "rejected", events: 0, actions: 0 };
  let payload: unknown;
  try {
    payload = raw.trim() === "" ? {} : JSON.parse(raw);
  } catch {
    return { status: 400, body: "invalid json", outcome: "error", events: 0, actions: 0 };
  }
  const deliveryId = def.deliveryHeader === undefined ? undefined : headers[def.deliveryHeader.toLowerCase()];
  if (!skipVerify && deliveryId !== undefined && !engine.store.claimDelivery(`${id}:${deliveryId}`)) {
    return { status: 200, body: "duplicate", outcome: "duplicate", events: 0, actions: 0 };
  }
  const view: WebhookView = { payload, headers, repo: "" };
  if (!filterMatches(def.filter, view)) return { status: 200, body: "filtered", outcome: "ignored", events: 0, actions: 0 };
  return dispatch(engine, r, id, view, raw, secret);
}

async function dispatch(
  engine: Engine,
  r: Resolved,
  id: string,
  view: WebhookView,
  raw: string,
  secret: string | undefined,
): Promise<HookResult> {
  const def = r.entry.value;
  const errors: string[] = [];
  let events = 0;
  let current = view;
  if (def.parser !== undefined) {
    const provider = r.set.provider(def.parser);
    if (provider === undefined)
      return { status: 500, body: r.set.explain("webhook provider", def.parser), outcome: "error", events: 0, actions: 0 };
    try {
      const parsed = await provider.def.parse(
        { headers: view.headers, raw, secret, payload: view.payload },
        {
          config: provider.ext.config,
          env: (name) => process.env[name],
          repos: () => [...engine.repos.values()].map((x) => ({ id: x.id, path: x.path, name: x.name })),
        },
      );
      current = { ...view, repo: parsed.repoPath ?? "" };
      events += emitAll(engine, id, parsed.events, errors);
      if (parsed.repoPath === undefined && def.actions.length === 0)
        return { status: 202, body: "repo not registered", outcome: "ignored", events, actions: 0 };
    } catch (e) {
      errors.push(message(e));
    }
  }
  let actions = 0;
  for (const a of def.actions) {
    if (!filterMatches(a.filter, current)) continue;
    try {
      events += await runAction(engine, r, a, current, id);
      actions++;
    } catch (e) {
      errors.push(message(e));
    }
  }
  const body = errors.length > 0 ? errors.join("; ") : `events ${events}, actions ${actions}`;
  return { status: errors.length > 0 ? 500 : 200, body, outcome: errors.length > 0 ? "error" : "ok", events, actions };
}
