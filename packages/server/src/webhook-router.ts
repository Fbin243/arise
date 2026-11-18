import {
  type Entry,
  type IntegrationSet,
  type Webhook,
  type WebhookView,
  expandSecret,
  filterMatches,
  getPath,
  renderBraces,
  verifyHmac,
  verifySignature,
} from "@arise/core";
import type { Engine, RepoRuntime } from "./engine.js";
import { processDelivery } from "./webhook-process.js";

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
  set: IntegrationSet;
  repo: RepoRuntime | undefined;
}

export interface HookOptions {
  skipVerify?: boolean;
  wait?: boolean;
}

const EVENT_HEADERS: Record<string, string> = { github: "x-github-event", gitlab: "x-gitlab-event" };
const DELIVERY_HEADERS: Record<string, string> = { github: "x-github-delivery", gitlab: "x-gitlab-event-uuid" };

export function resolveWebhook(engine: Engine, id: string): Resolved | undefined {
  const base = engine.baseRegistries.webhooks.get(id);
  if (base !== undefined) return { entry: base, set: engine.baseSet, repo: undefined };
  for (const rt of engine.repos.values()) {
    const e = rt.pipeline.registries.webhooks.get(id);
    if (e !== undefined && e.source === "project") return { entry: e, set: rt.set, repo: rt };
  }
  return undefined;
}

function insertRow(engine: Engine, webhookId: string, r: HookResult): string {
  const id = engine.store.id();
  engine.store.db
    .prepare("INSERT INTO webhook_deliveries(id, webhook_id, received_at, status, detail, events, actions) VALUES (?,?,?,?,?,?,?)")
    .run(id, webhookId, Date.now(), r.outcome, r.body.slice(0, 500), r.events, r.actions);
  return id;
}

function updateRow(engine: Engine, rowId: string, r: Pick<HookResult, "outcome" | "body" | "events" | "actions">): void {
  engine.store.db
    .prepare("UPDATE webhook_deliveries SET status = ?, detail = ?, events = ?, actions = ? WHERE id = ?")
    .run(r.outcome, r.body.slice(0, 500), r.events, r.actions, rowId);
}

export function deliveries(engine: Engine, webhookId: string, limit = 50): DeliveryRow[] {
  return engine.store.db
    .prepare("SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY received_at DESC, rowid DESC LIMIT ?")
    .all(webhookId, limit) as DeliveryRow[];
}

export function schemeOf(def: Webhook): string {
  if (def.signature !== undefined) return def.signature;
  return def.verify === undefined ? "none" : "legacy";
}

async function verified(r: Resolved, headers: Record<string, string>, raw: string, secret: string | undefined): Promise<boolean> {
  const def = r.entry.value;
  if (def.verify !== undefined) {
    const verify = def.verify;
    if ("kind" in verify) return verifyHmac(secret, raw, headers[verify.header.toLowerCase()], verify.prefix);
    const provider = r.set.provider(verify.provider);
    if (provider?.def.verify === undefined) return false;
    return provider.def.verify({ headers, raw, secret }).catch(() => false);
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

async function admit(engine: Engine, r: Resolved, id: string, headers: Record<string, string>, raw: string, skip: boolean) {
  const def = r.entry.value;
  if (!skip && !engine.hooks.allow(id, def.rateLimitPerMin)) return early(429, "rate limited", "rejected");
  const secret = expandSecret(def.secret, (name) => process.env[name]);
  if (!skip && !(await verified(r, headers, raw, secret))) return early(401, "bad signature", "rejected");
  const body = parsePayload(raw, def.transform !== undefined);
  if (!body.ok) return early(400, "invalid json", "error");
  if (def.events.length > 0) {
    const wanted = def.events.map((e) => e.toLowerCase());
    if (!eventNames(def, headers, body.payload).some((n) => wanted.includes(n))) return early(200, "event not subscribed", "ignored");
  }
  const deliveryHeader = def.deliveryHeader ?? DELIVERY_HEADERS[def.signature ?? ""];
  const deliveryId = deliveryHeader === undefined ? undefined : headers[deliveryHeader.toLowerCase()];
  if (!skip && deliveryId !== undefined && !engine.store.claimDelivery(`${id}:${deliveryId}`)) return early(200, "duplicate", "duplicate");
  const view: WebhookView = { payload: body.payload, headers, repo: "" };
  if (!filterMatches(def.filter, view)) return early(200, "filtered", "ignored");
  return { view, secret };
}

function finish(engine: Engine, rowId: string, work: Promise<HookResult | Awaited<ReturnType<typeof processDelivery>>>): Promise<void> {
  return work.then(
    (o) => updateRow(engine, rowId, o),
    (e: unknown) => updateRow(engine, rowId, { outcome: "error", body: e instanceof Error ? e.message : String(e), events: 0, actions: 0 }),
  );
}

export async function handleHook(
  engine: Engine,
  id: string,
  headers: Record<string, string>,
  raw: string,
  opts: HookOptions = {},
): Promise<HookResult> {
  const r = resolveWebhook(engine, id);
  if (r === undefined || !r.entry.enabled) return early(404, "unknown webhook", "unknown");
  const gate = await admit(engine, r, id, headers, raw, opts.skipVerify === true);
  if ("status" in gate) {
    insertRow(engine, id, gate);
    return gate;
  }
  const { view, secret } = gate;
  const coalesce = r.entry.value.coalesce;
  if (coalesce !== undefined && opts.wait !== true) {
    const key = renderBraces(coalesce.key, view);
    const count = engine.hooks.coalesce(`${id}:${key}`, coalesce, view, async (latest, n) => {
      const rowId = insertRow(engine, id, early(202, `flushing ${n} deliveries`, "accepted"));
      const work = finish(engine, rowId, processDelivery(engine, r, id, latest, raw, secret, n));
      engine.hooks.track(work);
      await work;
    });
    const result = early(202, `coalesced (${count} pending)`, "coalesced");
    insertRow(engine, id, result);
    return result;
  }
  if (opts.wait === true) {
    const out = await processDelivery(engine, r, id, view, raw, secret).catch((e: unknown) => ({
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
  engine.hooks.track(finish(engine, rowId, processDelivery(engine, r, id, view, raw, secret)));
  return accepted;
}
