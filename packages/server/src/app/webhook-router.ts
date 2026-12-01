import {
  type Entry,
  type ModuleSet,
  type Webhook,
  expandSecret,
  matches,
  getPath,
  isScriptRef,
  renderString,
  eventContext,
  verifyHmac,
} from "@arise/core";
import { verifySignature } from "@arise/sdk/protocol";
import type { QuestService, RepoRuntime } from "./quest-service.js";
import type { BusEvent } from "@arise/sdk/plugin";
import { type HookPayload, processDelivery } from "./webhook-process.js";

export interface HookResult {
  status: number;
  body: string;
  outcome: "ok" | "ignored" | "rejected" | "duplicate" | "error" | "unknown" | "accepted" | "coalesced";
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

export interface Resolved {
  entry: Entry<Webhook>;
  set: ModuleSet;
  repo: RepoRuntime | undefined;
}

export interface HookOptions {
  skipVerify?: boolean;
  wait?: boolean;
}

export interface HookRequest extends HookOptions {
  headers: Record<string, string>;
  raw: string;
  query?: Record<string, string>;
}

const EVENT_HEADERS: Record<string, string> = { github: "x-github-event", gitlab: "x-gitlab-event" };
const DELIVERY_HEADERS: Record<string, string> = { github: "x-github-delivery", gitlab: "x-gitlab-event-uuid" };

export function resolveWebhook(engine: QuestService, id: string): Resolved | undefined {
  const base = engine.config.baseRegistries.webhooks.get(id);
  if (base !== undefined) return { entry: base, set: engine.config.baseSet, repo: undefined };
  for (const rt of engine.config.repos.values()) {
    const e = rt.pipeline.registries.webhooks.get(id);
    if (e !== undefined && e.source === "project") return { entry: e, set: rt.set, repo: rt };
  }
  return undefined;
}

function insertRow(engine: QuestService, webhookId: string, r: HookResult): string {
  return engine.store.webhookDeliveries.record(webhookId, {
    status: r.outcome,
    detail: r.body.slice(0, 500),
    events: r.events,
    actions: r.actions,
  });
}

function updateRow(engine: QuestService, rowId: string, r: Pick<HookResult, "outcome" | "body" | "events" | "actions">): void {
  engine.store.webhookDeliveries.update(rowId, { status: r.outcome, detail: r.body.slice(0, 500), events: r.events, actions: r.actions });
}

export function deliveries(engine: QuestService, webhookId: string, limit = 50): DeliveryRow[] {
  return engine.store.webhookDeliveries.list(webhookId, limit);
}

async function verified(r: Resolved, headers: Record<string, string>, raw: string, secret: string | undefined): Promise<boolean> {
  const def = r.entry.value;
  if (def.verify !== undefined) {
    const verify = def.verify;
    if ("kind" in verify) return verifyHmac(secret, raw, headers[verify.header.toLowerCase()], verify.prefix);
    const provider = r.set.provider(verify.provider);
    if (provider?.def.verify === undefined) return false;
    return await provider.def.verify({ headers, raw, secret }).then(
      (ok) => ok,
      () => false,
    );
  }
  const scheme = def.signature ?? "none";
  return verifySignature({
    scheme,
    secret,
    raw,
    headers,
    ...(def.signatureHeader === undefined ? {} : { header: def.signatureHeader }),
    prefix: def.signaturePrefix,
  });
}

function eventNames(def: Webhook, headers: Record<string, string>, payload: unknown): string[] {
  const header = def.eventHeader ?? EVENT_HEADERS[def.signature ?? ""] ?? "x-event-type";
  const names = [
    headers[header.toLowerCase()],
    getPath(payload, "object_kind"),
    getPath(payload, "event_name"),
    getPath(payload, "event_type"),
  ];
  return names.filter((n): n is string => typeof n === "string" && n !== "").map((n) => n.toLowerCase());
}

function parsePayload(raw: string, lenient: boolean): { ok: true; payload: unknown } | { ok: false } {
  if (raw.trim() === "") return { ok: true, payload: {} };
  try {
    return { ok: true, payload: JSON.parse(raw) };
  } catch {
    return lenient ? { ok: true, payload: null } : { ok: false };
  }
}

function early(status: number, body: string, outcome: HookResult["outcome"]): HookResult {
  return { status, body, outcome, events: 0, actions: 0 };
}

interface Admission {
  id: string;
  headers: Record<string, string>;
  raw: string;
  skip: boolean;
  query?: Record<string, string>;
}

function payloadOf(body: unknown, request: Admission, r: Resolved): HookPayload {
  return {
    body,
    headers: request.headers,
    repo: r.repo?.path ?? "",
    ...(request.query === undefined ? {} : { query: request.query }),
  };
}

async function admit(engine: QuestService, r: Resolved, request: Admission) {
  const { id, headers, raw, skip } = request;
  const def = r.entry.value;
  if (!skip && !engine.automation.hooks.allow(id, def.rateLimitPerMin)) return early(429, "rate limited", "rejected");
  const secret = expandSecret(def.secret, (name) => engine.env(name));
  if (!skip && !(await verified(r, headers, raw, secret))) return early(401, "bad signature", "rejected");
  const body = parsePayload(raw, def.parser !== undefined && isScriptRef(def.parser));
  if (!body.ok) return early(400, "invalid json", "error");
  if (def.events.length > 0) {
    const wanted = def.events.map((e) => e.toLowerCase());
    if (!eventNames(def, headers, body.payload).some((n) => wanted.includes(n))) return early(200, "event not subscribed", "ignored");
  }
  const deliveryHeader = def.deliveryHeader ?? DELIVERY_HEADERS[def.signature ?? ""];
  const deliveryId = deliveryHeader === undefined ? undefined : headers[deliveryHeader.toLowerCase()];
  if (!skip && deliveryId !== undefined && !engine.store.deliveries.claim(`${id}:${deliveryId}`))
    return early(200, "duplicate", "duplicate");
  const view = payloadOf(body.payload, request, r);
  if (!matches(view, def.filter)) return early(200, "filtered", "ignored");
  return { view, secret };
}

function finish(
  engine: QuestService,
  rowId: string,
  work: Promise<HookResult | Awaited<ReturnType<typeof processDelivery>>>,
): Promise<void> {
  return work.then(
    (o) => updateRow(engine, rowId, o),
    (e: unknown) => updateRow(engine, rowId, { outcome: "error", body: e instanceof Error ? e.message : String(e), events: 0, actions: 0 }),
  );
}

async function drive(engine: QuestService, event: BusEvent): Promise<void> {
  engine.outbox.drain();
  engine.triggers.expedite(event);
  for (let round = 0; round < 8; round++) {
    const ran = await engine.worker.tick();
    await engine.worker.idle();
    engine.outbox.drain();
    if (ran.length === 0) return;
  }
}

function resultOf(engine: QuestService, rowId: string): HookResult {
  const row = engine.store.webhookDeliveries.get(rowId);
  if (row === undefined || row.status === "accepted" || row.status === "coalesced") return early(202, "accepted", "accepted");
  if (row.status === "error") return { status: 500, body: row.detail, outcome: "error", events: row.events, actions: 0 };
  if (row.status === "ignored") return { status: 200, body: row.detail, outcome: "ignored", events: 0, actions: 0 };
  return { status: 200, body: row.detail, outcome: "ok", events: row.events, actions: row.actions };
}

async function accept(
  engine: QuestService,
  id: string,
  view: HookPayload,
  how: { raw: string; wait: boolean; coalescing: boolean },
): Promise<HookResult> {
  const { raw, wait, coalescing } = how;
  const grouped = coalescing && !wait;
  const rowId = insertRow(engine, id, grouped ? early(202, "coalesced", "coalesced") : early(202, "accepted", "accepted"));
  const event = engine.bus.emit(`hook.${id}`, { ...view, raw, delivery: rowId }, { source: `hook:${id}` });
  if (event === undefined) return early(500, "delivery was not stored", "error");
  if (wait) {
    await drive(engine, event);
    return resultOf(engine, rowId);
  }
  engine.automation.hooks.track(engine.worker.tick());
  return grouped ? early(202, "coalesced", "coalesced") : early(202, "accepted", "accepted");
}

export function handleHook(engine: QuestService, id: string, request: HookRequest): Promise<HookResult> {
  if (engine.automation.blocked) return Promise.resolve(early(503, "maintenance", "rejected"));
  return engine.automation.track(handleHookNow(engine, id, request));
}

async function handleHookNow(engine: QuestService, id: string, request: HookRequest): Promise<HookResult> {
  const { raw } = request;
  const headers = Object.fromEntries(Object.entries(request.headers).map(([key, value]) => [key.toLowerCase(), value]));
  const opts = request;
  const r = resolveWebhook(engine, id);
  if (r === undefined || !r.entry.enabled) return early(404, "unknown webhook", "unknown");
  const gate = await admit(engine, r, {
    id,
    headers,
    raw,
    skip: opts.skipVerify === true,
    ...(request.query === undefined ? {} : { query: request.query }),
  });
  if (engine.automation.blocked) return early(503, "maintenance", "rejected");
  if ("status" in gate) {
    insertRow(engine, id, gate);
    return gate;
  }
  const { view, secret } = gate;
  const input = { r, id, raw, secret };
  const def = r.entry.value;
  if (def.then.length > 0 && !def.deliverOnly)
    return accept(engine, id, view, { raw, wait: opts.wait === true, coalescing: def.coalesce !== undefined });
  const coalesce = def.coalesce;
  if (coalesce !== undefined && opts.wait !== true && (def.deliverOnly || def.then.length === 0)) {
    const key = renderString(coalesce.key, eventContext({ payload: view, name: `hook.${id}`, source: `hook:${id}`, key: null }));
    const count = engine.automation.hooks.coalesce(`${id}:${key}`, coalesce, {
      view,
      run: async (latest, n) => {
        const rowId = insertRow(engine, id, early(202, `flushing ${n} deliveries`, "accepted"));
        const work = finish(engine, rowId, processDelivery(engine, input, latest, n));
        engine.automation.hooks.track(work);
        await work;
      },
    });
    const result = early(202, `coalesced (${count} pending)`, "coalesced");
    insertRow(engine, id, result);
    return result;
  }
  if (opts.wait === true) {
    const out = await processDelivery(engine, input, view).catch((e: unknown) => ({
      status: 500,
      body: e instanceof Error ? e.message : String(e),
      outcome: "error" as const,
      events: 0,
      actions: 0,
    }));
    insertRow(engine, id, out);
    return out;
  }
  const accepted = early(202, "accepted", "accepted");
  const rowId = insertRow(engine, id, accepted);
  engine.automation.hooks.track(finish(engine, rowId, processDelivery(engine, input, view)));
  return accepted;
}
