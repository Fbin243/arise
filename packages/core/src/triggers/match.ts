import type { BusEvent } from "@arise/sdk/plugin";
import { matches } from "../engine/template.js";
import { ExprError, parseExpr } from "../expr/expr.js";
import { recordOf } from "../script/protocol.js";
import { filterMatches, webhookViewOf } from "../webhook.js";

function holds(source: string, event: BusEvent): boolean {
  try {
    return parseExpr(source).evaluate({ event: event.payload, eventName: event.name });
  } catch (error) {
    if (error instanceof ExprError) return false;
    throw error;
  }
}

export function triggerIfMatches(ifExpr: string | null, event: BusEvent): boolean {
  if (ifExpr === null || ifExpr === "") return true;
  const trimmed = ifExpr.trim();
  if (!trimmed.startsWith("{")) return holds(trimmed, event);
  const filter = recordOf(JSON.parse(trimmed));
  if (event.name.startsWith("hook.")) return filterMatches(filter, webhookViewOf(event.payload));
  return matches(event.payload, filter);
}
