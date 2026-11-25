import type { BusEvent } from "@arise/sdk/plugin";
import { eventContext } from "../event-context.js";
import { matches } from "../exec/template.js";
import { ExprError, parseExpr } from "../expr/expr.js";
import { recordOf } from "../script/protocol.js";

export function conditionOf(def: { match?: Record<string, unknown> | undefined; if?: string | undefined }): string | null {
  if (def.match !== undefined) return JSON.stringify(def.match);
  return def.if ?? null;
}

function holds(source: string, event: BusEvent): boolean {
  try {
    return parseExpr(source).evaluate(eventContext(event));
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
  return matches(event.payload, filter);
}
