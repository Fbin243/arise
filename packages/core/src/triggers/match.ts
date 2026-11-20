import type { BusEvent } from "@arise/sdk/plugin";
import { matches } from "../engine/template.js";
import { filterMatches, webhookViewOf, type WebhookView } from "../webhook.js";
import { recordOf } from "../script/protocol.js";

export function triggerIfMatches(ifExpr: string | null, event: BusEvent): boolean {
  if (ifExpr === null || ifExpr === "") return true;
  const trimmed = ifExpr.trim();
  if (trimmed.startsWith("{")) {
    const parsed: unknown = JSON.parse(trimmed);
    const filter = recordOf(parsed);
    if (event.name.startsWith("hook.")) return filterMatches(filter, webhookViewOf(event.payload));
    return matches(event.payload, filter);
  }
  const view: WebhookView = { payload: event.payload, headers: {}, repo: "" };
  return filterMatches({ [trimmed]: true }, view) || matches(event.payload, { [trimmed]: true });
}
