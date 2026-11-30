import { Hono } from "hono";
import { triggerOrigin } from "@arise/core";
import type { QuestService } from "../app/quest-service.js";

export function compiledTriggers(engine: QuestService) {
  const rows = engine.store.triggers.list();
  const items = rows
    .filter((row) => row.waitToken === undefined || row.waitToken === null)
    .map((row) => ({
      id: row.id,
      source: row.source,
      ...triggerOrigin(row.source),
      when: row.when,
      ifExpr: row.ifExpr,
      filterScript: row.filterScript,
      dedupeKey: row.dedupeKey,
      debounceMs: row.debounceMs,
      maxWaitMs: row.maxWaitMs ?? null,
      rateLimit: row.rateLimit,
      concurrency: row.concurrency,
      action: row.then,
    }));
  return { items, waits: rows.length - items.length };
}

export function triggerRoutes(engine: QuestService) {
  return new Hono().get("/compiled-triggers", (c) => c.json(compiledTriggers(engine)));
}
