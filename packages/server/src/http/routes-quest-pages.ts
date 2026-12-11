import { Hono } from "hono";
import { z } from "zod";
import type { QuestService } from "../app/quest-service.js";
import { questSummaries } from "../app/quest-pages.js";
import type { PendingFormsOf } from "../app/runtime-form-view.js";
import { valid } from "./validate.js";

const query = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  q: z.string().max(256).optional(),
  after: z.string().min(1).max(512).optional(),
  repo: z.string().min(1).max(512).optional(),
});

export function questPageRoutes(engine: Pick<QuestService, "store">, pendingForms?: PendingFormsOf) {
  return new Hono()
    .get("/quest-summaries", valid("query", query), (c) => {
      const input = c.req.valid("query");
      return c.json(questSummaries(engine.store, { ...input, limit: input.limit ?? 100 }, pendingForms));
    })
    .get("/quest-identities/:prefix", valid("param", z.object({ prefix: z.string().min(1).max(512) })), (c) => {
      const matches = engine.store.quests.identities(c.req.valid("param").prefix);
      const id = matches[0];
      if (id === undefined) return c.json({ error: "quest not found", code: "QUEST_NOT_FOUND" }, 404);
      if (matches.length > 1) {
        return c.json({ error: "ambiguous quest prefix", code: "QUEST_AMBIGUOUS", matches, truncated: true }, 409);
      }
      return c.json({ id });
    });
}
