import { type ExecResult, expandSecret, recordOf } from "@arise/core";
import type { BusEvent } from "@arise/sdk/plugin";
import { deliver } from "../infra/deliver.js";
import type { QuestService } from "./quest-service.js";
import { type HookPayload, emitAll, parsed, transform } from "./webhook-process.js";
import { resolveWebhook } from "./webhook-router.js";

export interface DeliveryMark {
  status: string;
  detail: string;
  events?: number;
  actions?: number;
}

export function markDelivery(engine: QuestService, event: BusEvent, mark: DeliveryMark): void {
  const id = event.payload["delivery"];
  if (typeof id !== "string") return;
  const row = engine.store.webhookDeliveries.get(id);
  if (row === undefined) return;
  engine.store.webhookDeliveries.update(id, {
    status: mark.status,
    detail: mark.detail.slice(0, 500),
    events: mark.events ?? row.events,
    actions: mark.actions ?? row.actions,
  });
}

export function addDeliveryEvents(engine: QuestService, event: BusEvent, events: number): void {
  const id = event.payload["delivery"];
  const row = typeof id === "string" ? engine.store.webhookDeliveries.get(id) : undefined;
  if (row === undefined || row.status !== "ok" || events === 0) return;
  const total = row.events + events;
  engine.store.webhookDeliveries.update(row.id, {
    status: "ok",
    detail: `events ${String(total)}, actions ${String(row.actions)}`,
    events: total,
    actions: row.actions,
  });
}

export async function runWebhookStage(engine: QuestService, row: { source: string }, event: BusEvent, count: number): Promise<ExecResult> {
  const id = row.source.slice("webhook:".length);
  const r = resolveWebhook(engine, id);
  if (r === undefined || !r.entry.enabled) {
    markDelivery(engine, event, { status: "ignored", detail: "webhook is no longer registered" });
    return { detail: "webhook is no longer registered", events: 0 };
  }
  const def = r.entry.value;
  const raw = typeof event.payload["raw"] === "string" ? event.payload["raw"] : "";
  const start: HookPayload = {
    ...event.payload,
    body: event.payload["body"],
    headers: Object.fromEntries(
      Object.entries(recordOf(event.payload["headers"])).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    ),
    repo: typeof event.payload["repo"] === "string" ? event.payload["repo"] : "",
  };
  const secret = expandSecret(def.secret, (name) => engine.env(name));
  const input = { r, id, raw, secret };
  const t = await transform(engine, input, start);
  if (t.failed) throw new Error(`transform failed: ${t.ignore ?? ""}`);
  if (t.ignore !== null) {
    markDelivery(engine, event, { status: "ignored", detail: `ignored: ${t.ignore}`, events: 0, actions: 0 });
    return { detail: `ignored: ${t.ignore}`, events: 0 };
  }
  const errors: string[] = [];
  const p = await parsed(engine, input, t.view, errors);
  if (t.notify !== "" && def.deliver.length > 0)
    await deliver(engine, def.deliver, { area: "hooks", source: id, title: id, text: t.notify });
  const events = emitAll(engine, { id, repoId: r.repo?.id }, t.events, errors) + p.events;
  engine.bus.emit(
    `hook.${id}.ready`,
    {
      ...p.view,
      coalesced: count,
      delivery: event.payload["delivery"] ?? null,
    },
    { key: `ready:${event.id}`, source: `hook:${id}` },
  );
  const detail = errors.length > 0 ? errors.join("; ") : `events ${String(events)}, actions ${String(def.then.length)}`;
  markDelivery(engine, event, {
    status: errors.length > 0 ? "error" : "ok",
    detail,
    events,
    actions: def.then.length,
  });
  return { detail, events };
}
